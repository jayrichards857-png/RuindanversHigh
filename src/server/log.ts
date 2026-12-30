/**
 * The server's log. In production every line is one JSON object, which
 * hosting services can search and alert on. In development it is plain text.
 *
 * Never log what people typed, names, emails, addresses, tokens or request
 * bodies. School and pass ids are fine: they mean nothing outside the
 * database. PostgreSQL errors are cut down to their code and message, because
 * their "detail" can quote the row.
 *
 * REALPASS_ERROR_WEBHOOK (optional) gets a copy of every error, for a chat
 * channel or an error-tracking service. The same rules apply to it.
 */
type Fields = Record<string, string | number | boolean | null | undefined>;

export function describeError(e: unknown): Fields {
  if (!(e instanceof Error)) return { error: String(e).slice(0, 200) };
  const { code, constraint, table } = e as { code?: string; constraint?: string; table?: string };
  // A unique-key message is safe ("duplicate key value violates…"); one about a bad value can quote it.
  const quoting = typeof code === "string" && /^22/.test(code);
  return { error: e.name, message: quoting ? "invalid value for a column" : e.message.slice(0, 300), code, constraint, table, at: e.stack?.split("\n").slice(1, 4).map((l) => l.trim().replace(/^at /, "").replace(/file:\/\/\S*\/(?=[^/]+$)/, "")).join(" < ") };
}

function write(level: "info" | "warn" | "error", event: string, fields: Fields) {
  const line = process.env.NODE_ENV === "production" ? JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }) : `[realpass] ${event}${Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : ""}`;
  console[level](line);
}

let sent = { minute: 0, count: 0 };

function report(event: string, fields: Fields) {
  const url = process.env.REALPASS_ERROR_WEBHOOK?.trim();
  if (!url) return;
  const minute = Math.floor(Date.now() / 60_000);
  if (sent.minute !== minute) sent = { minute, count: 0 };
  if (++sent.count > 10) return; // a flood of errors must not become a flood of messages
  const text = `HallTempo: ${event} (${fields.error ?? ""} ${fields.message ?? ""})`.slice(0, 500);
  void fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, content: text, event, ...fields }), signal: AbortSignal.timeout(5000) }).catch(() => console.warn("[realpass] the error webhook did not answer"));
}

export const log = {
  info: (event: string, fields: Fields = {}) => write("info", event, fields),
  warn: (event: string, fields: Fields = {}) => write("warn", event, fields),
  error: (event: string, e: unknown, fields: Fields = {}) => {
    const all = { ...fields, ...describeError(e) };
    write("error", event, all);
    report(event, all);
  },
};
