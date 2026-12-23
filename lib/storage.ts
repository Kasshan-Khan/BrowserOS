import 'server-only';

// Uploaded files live in a private Supabase Storage bucket, reached through
// its REST API with the project's secret (service role) key. Browsers never
// talk to Supabase: downloads go through /api/fs/:id/download, which checks
// permissions first.
//
//   SUPABASE_URL                 https://<ref>.supabase.co (NEXT_PUBLIC_SUPABASE_URL also works)
//   SUPABASE_SERVICE_ROLE_KEY    secret key (sb_secret_… or the legacy service_role JWT)
//   SUPABASE_STORAGE_BUCKET      optional, default "browseros-files"; created if missing

function config() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'browseros-files';
  return { url, key, bucket };
}

export function isStorageConfigured(): boolean {
  const { url, key } = config();
  return Boolean(url && key);
}

export class StorageError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'StorageError';
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const { key } = config();
  // New secret keys go in "apikey" only; legacy service_role JWTs also as a bearer token
  return { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), ...extra };
}

const objectPath = (key: string) => key.split('/').map(encodeURIComponent).join('/');

async function request(path: string, init: RequestInit): Promise<Response> {
  const { url } = config();
  if (!isStorageConfigured()) throw new StorageError('File storage is not set up', 503);
  return fetch(`${url}/storage/v1${path}`, { ...init, signal: AbortSignal.timeout(30_000) });
}

async function fail(res: Response, what: string): Promise<never> {
  const body = (await res.text().catch(() => '')).slice(0, 300);
  throw new StorageError(`Storage ${what} failed (${res.status}): ${body}`, res.status);
}

let bucketChecked = false;

/** Creates the private bucket once, if it does not exist yet. */
async function ensureBucket(): Promise<void> {
  if (bucketChecked) return;
  const { bucket } = config();
  const res = await request(`/bucket/${encodeURIComponent(bucket)}`, { method: 'GET', headers: headers() });
  if (res.ok) {
    bucketChecked = true;
    return;
  }
  const created = await request('/bucket', {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: bucket, name: bucket, public: false }),
  });
  // 409/400 "already exists": another request created it first
  if (!created.ok && created.status !== 409 && created.status !== 400) await fail(created, 'bucket creation');
  bucketChecked = true;
}

export async function putObject(key: string, body: ArrayBuffer, contentType: string): Promise<void> {
  await ensureBucket();
  const res = await request(`/object/${encodeURIComponent(config().bucket)}/${objectPath(key)}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': contentType || 'application/octet-stream', 'x-upsert': 'true' }),
    body,
  });
  if (!res.ok) await fail(res, 'upload');
}

/** The object's bytes, streamed. */
export async function getObject(key: string): Promise<Response> {
  const res = await request(`/object/authenticated/${encodeURIComponent(config().bucket)}/${objectPath(key)}`, {
    method: 'GET',
    headers: headers(),
  });
  if (!res.ok) await fail(res, 'download');
  return res;
}

export async function copyObject(sourceKey: string, destinationKey: string): Promise<void> {
  const res = await request('/object/copy', {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ bucketId: config().bucket, sourceKey, destinationKey }),
  });
  if (!res.ok) await fail(res, 'copy');
}

/** Deletes objects; ones that no longer exist are not an error. */
export async function deleteObjects(keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 500) {
    const res = await request(`/object/${encodeURIComponent(config().bucket)}`, {
      method: 'DELETE',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: keys.slice(i, i + 500) }),
    });
    if (!res.ok) await fail(res, 'delete');
  }
}
