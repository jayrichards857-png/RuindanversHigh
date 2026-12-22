/** An error with an HTTP status and a message that is safe to show the person. */
export class HttpError extends Error {
  status: number;
  /** Tells the app what to show next, for the few cases where that isn't just the message. */
  code?: "two-step-setup" | "confirm";
  constructor(status: number, message: string, code?: HttpError["code"]) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
