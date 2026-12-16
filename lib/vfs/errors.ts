/** A file-system error whose message is safe to show the user. */
export class VfsError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message);
    this.name = 'VfsError';
  }
}
