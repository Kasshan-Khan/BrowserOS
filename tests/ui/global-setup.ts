import { assertLocal } from './support';

export default async function globalSetup() {
  assertLocal();
  const base = process.env.E2E_BASE_URL || 'http://localhost:3000';
  const res = await fetch(`${base}/api/health`).catch(() => null);
  if (!res?.ok) throw new Error(`The app is not running at ${base}: start it with npm run dev or npm start`);
}
