/** A file-system error whose message is safe to show the user. */
export class VfsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 413 = 400,
    /** Lets the browser react to a particular error */
    readonly code?: 'DIFFERENT_OWNER',
  ) {
    super(message);
    this.name = 'VfsError';
  }
}
