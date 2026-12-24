// Saves a text file while it is being written. Lives outside of the window, so
// closing it right after typing loses nothing.

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error' | 'gone';

const DELAY_MS = 1000;
const RETRY_MS = 5000;
const KEEPALIVE_MAX = 60_000; // browsers refuse larger requests that outlive the page

export class TextSaver {
  private pending: string | null = null;
  private saving: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly nodeId: string,
    /** Called when the status changes; saved: the text that is now on the server */
    public onStatus: (status: SaveStatus, saved?: string) => void,
  ) {}

  get hasUnsaved() { return this.pending !== null || this.saving !== null; }

  edit(text: string) {
    this.pending = text;
    this.onStatus('unsaved');
    this.schedule(DELAY_MS);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  /** Saves what is not saved yet; one request at a time, the newest text last. */
  async flush(leaving = false): Promise<void> {
    clearTimeout(this.timer);
    if (this.saving && !leaving) await this.saving;
    if (this.pending === null) return;
    const text = this.pending;
    this.pending = null;
    this.onStatus('saving');
    this.saving = this.send(text, leaving).finally(() => { this.saving = null; });
    await this.saving;
  }

  private async send(text: string, leaving: boolean): Promise<void> {
    let status = 0;
    try {
      const body = JSON.stringify({ content: text });
      const res = await fetch(`/api/fs/${this.nodeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body,
        keepalive: leaving && body.length < KEEPALIVE_MAX,
      });
      status = res.status;
    } catch { /* no connection */ }

    if (status >= 200 && status < 300) {
      this.onStatus(this.pending === null ? 'saved' : 'unsaved', text);
    } else if (status === 403 || status === 404) {
      this.onStatus('gone');
    } else {
      this.pending ??= text; // unless there is newer text already
      this.onStatus('error');
      this.schedule(RETRY_MS);
    }
  }
}
