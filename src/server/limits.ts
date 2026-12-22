/**
 * Limits on guessing. The counts live in the database, so they survive a
 * restart and are shared by every server process.
 *
 * Password guesses are counted per ACCOUNT, whatever address they come from.
 * Counting only by address does not work: the X-Forwarded-For header that
 * carries the address can be written by whoever sends the request.
 *
 * Counting only per account would let a student lock a teacher out on purpose
 * by typing wrong passwords. So a browser that has already signed in to the
 * account carries a cookie (rp_browser) that gives it its own allowance.
 * That cookie never signs anyone in. It only decides which count is used.
 */
import { newToken, sha256 } from "./auth";
import { inSchool, type Db, type Tx } from "./db";
import { HttpError } from "./errors";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export const LIMITS = {
  /** Wrong passwords for one account from browsers it has not used before. */
  account: { max: 8, windowMs: 15 * MIN },
  /** Wrong passwords for one account from a browser it has used before. */
  browser: { max: 8, windowMs: 15 * MIN },
  /**
   * Wrong passwords for any account from one address, from browsers those
   * accounts have not used before. High, because a whole school can share one
   * address: too low, and ordinary typos (or one student doing it on purpose)
   * would keep everyone there from signing in.
   */
  address: { max: 300, windowMs: 15 * MIN },
  /** Invitation links that do not exist, from one address. */
  invitation: { max: 30, windowMs: 15 * MIN },
  /** Demo sessions opened from one address. */
  demo: { max: 300, windowMs: 15 * MIN },
} as const;
type Limit = keyof typeof LIMITS;

const minutes = (ms: number) => {
  const n = Math.max(1, Math.ceil(ms / MIN));
  return `${n} minute${n === 1 ? "" : "s"}`;
};

export class LimitError extends HttpError {
  retryAfter: number;
  constructor(what: string, waitMs: number) {
    super(429, `${what} Wait ${minutes(waitMs)} and try again.`);
    this.retryAfter = Math.max(1, Math.ceil(waitMs / 1000));
  }
}

// Keys are hashed so the table never holds an email or a full address.
const keyOf = (limit: Limit, who: string) => `${limit}:${sha256(who).slice(0, 32)}`;

/** Counts one try. `wait` is 0 when it is allowed, or how long until the next one is. A blocked try does not extend the wait. */
async function take(t: Tx, limit: Limit, who: string, now = Date.now()): Promise<{ wait: number; left: number }> {
  const { max, windowMs } = LIMITS[limit];
  const key = keyOf(limit, who);
  await t.run("INSERT INTO rate_limits (key, count, window_start, expires_at) VALUES ($1, 0, $2, $3) ON CONFLICT (key) DO NOTHING", [key, now, now + windowMs]);
  // Requests that arrive together, on any server, wait here for each other.
  const row = (await t.one<{ count: number; window_start: number }>("SELECT count, window_start FROM rate_limits WHERE key = $1 FOR UPDATE", [key]))!;
  const fresh = now - row.window_start >= windowMs;
  if (!fresh && row.count >= max) return { wait: row.window_start + windowMs - now, left: 0 };
  const count = fresh ? 1 : row.count + 1;
  await t.run("UPDATE rate_limits SET count = $2, window_start = $3, expires_at = $4 WHERE key = $1", [key, count, fresh ? now : row.window_start, (fresh ? now : row.window_start) + windowMs]);
  return { wait: 0, left: max - count };
}

const giveBack = (t: Tx, limit: Limit, who: string) => t.run("UPDATE rate_limits SET count = count - 1 WHERE key = $1 AND count > 0", [keyOf(limit, who)]);
const forget = (t: Tx, limit: Limit, who: string) => t.run("DELETE FROM rate_limits WHERE key = $1", [keyOf(limit, who)]);

/** Counts one use of something that is limited by address only. */
export async function takeByAddress(db: Db, limit: "invitation" | "demo", address: string, what: string) {
  const { wait } = await db.tx(null, (t) => take(t, limit, address));
  if (wait) throw new LimitError(what, wait);
}

/* ------------------------ Checking a password ------------------------- */

export interface Guess {
  /** The school, or the code that was typed when no school has it. */
  school: string;
  email: string;
  address: string;
  /** The rp_browser cookie, if the browser sent one. */
  browser: string | null;
}

/**
 * Runs `check` (which verifies a password) if this account and address still
 * have tries left. The try is counted BEFORE the password is checked, so
 * requests that arrive together, even on different servers, cannot slip past.
 * A correct password clears the count. `onWrong` hears about a wrong one, and
 * whether it was the last try allowed for now.
 */
export async function limitGuesses(db: Db, g: Guess, check: () => Promise<boolean>, onWrong?: (last: boolean) => Promise<unknown>): Promise<boolean> {
  const known = await isKnownBrowser(db, g);
  const account = `${g.school}|${g.email}`;
  const [limit, who]: [Limit, string] = known ? ["browser", `${sha256(g.browser!)}|${account}`] : ["account", account];
  // Always the account first, then the address: the same order everywhere means two requests can't block each other.
  const { wait, left } = await db.tx(null, async (t) => {
    const byAccount = await take(t, limit, who);
    if (byAccount.wait || known) return byAccount;
    const byAddress = await take(t, "address", g.address);
    if (byAddress.wait) await giveBack(t, limit, who); // not checked, so it doesn't count against the account
    return byAddress.wait ? byAddress : byAccount;
  });
  if (wait) throw new LimitError("Too many sign-in attempts.", wait);
  if (!(await check())) {
    await onWrong?.(left === 0);
    return false;
  }
  await db.tx(null, async (t) => {
    await forget(t, limit, who);
    if (!known) await giveBack(t, "address", g.address);
  });
  return true;
}

/* -------------------------- Known browsers ---------------------------- */

export const BROWSER_COOKIE = "rp_browser";
export const BROWSER_DAYS = 180;

async function isKnownBrowser(db: Db, g: Guess): Promise<boolean> {
  const token = g.browser;
  if (!token || token.length > 200) return false;
  const row = await inSchool(db, g.school, (t) => t.one("SELECT 1 FROM known_browsers b JOIN users u ON u.id = b.user_id WHERE b.token_hash = $1 AND u.email = $2 AND b.expires_at > $3", [sha256(token), g.email, Date.now()]));
  return Boolean(row);
}

/** After a correct password: remembers this browser for this account. Returns the cookie value to set. */
export async function rememberBrowser(t: Tx, token: string | null, userId: string, now = Date.now()): Promise<string> {
  // One browser (a shared classroom computer) can be known to several accounts. A value we never gave out is replaced.
  const mine = token && token.length <= 200 && (await t.one("SELECT 1 FROM known_browsers WHERE token_hash = $1", [sha256(token)])) ? token : newToken();
  await t.run("INSERT INTO known_browsers (token_hash, school_id, user_id, expires_at) VALUES ($1, $2, $3, $4) ON CONFLICT (token_hash, user_id) DO UPDATE SET expires_at = excluded.expires_at", [sha256(mine), t.schoolId, userId, now + BROWSER_DAYS * DAY]);
  return mine;
}
