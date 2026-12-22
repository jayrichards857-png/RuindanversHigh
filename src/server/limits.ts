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
import { tx, type Db } from "./db";
import { HttpError } from "./schools";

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
function take(db: Db, limit: Limit, who: string, now = Date.now()): { wait: number; left: number } {
  const { max, windowMs } = LIMITS[limit];
  const key = keyOf(limit, who);
  const row = db.prepare("SELECT count, window_start FROM rate_limits WHERE key = ?").get(key) as { count: number; window_start: number } | undefined;
  if (!row || now - row.window_start >= windowMs) {
    db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").run(now);
    db.prepare("INSERT INTO rate_limits (key, count, window_start, expires_at) VALUES (?, 1, ?, ?) ON CONFLICT (key) DO UPDATE SET count = 1, window_start = excluded.window_start, expires_at = excluded.expires_at").run(key, now, now + windowMs);
    return { wait: 0, left: max - 1 };
  }
  if (row.count >= max) return { wait: row.window_start + windowMs - now, left: 0 };
  db.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").run(key);
  return { wait: 0, left: max - row.count - 1 };
}

const giveBack = (db: Db, limit: Limit, who: string) => db.prepare("UPDATE rate_limits SET count = count - 1 WHERE key = ? AND count > 0").run(keyOf(limit, who));
const forget = (db: Db, limit: Limit, who: string) => db.prepare("DELETE FROM rate_limits WHERE key = ?").run(keyOf(limit, who));

/** Counts one use of something that is limited by address only. */
export function takeByAddress(db: Db, limit: "invitation" | "demo", address: string, what: string) {
  const { wait } = tx(db, () => take(db, limit, address));
  if (wait) throw new LimitError(what, wait);
}

/* ------------------------ Checking a password ------------------------- */

export interface Guess {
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
export function limitGuesses(db: Db, g: Guess, check: () => boolean, onWrong?: (last: boolean) => void): boolean {
  const known = isKnownBrowser(db, g.browser, g.email);
  const [limit, who]: [Limit, string] = known ? ["browser", `${sha256(g.browser!)}|${g.email}`] : ["account", g.email];
  const { wait, left } = tx(db, () => {
    const byAccount = take(db, limit, who);
    if (byAccount.wait || known) return byAccount;
    const byAddress = take(db, "address", g.address);
    if (byAddress.wait) giveBack(db, limit, who); // not checked, so it doesn't count against the account
    return byAddress.wait ? byAddress : byAccount;
  });
  if (wait) throw new LimitError("Too many sign-in attempts.", wait);
  if (!check()) {
    onWrong?.(left === 0);
    return false;
  }
  tx(db, () => {
    forget(db, limit, who);
    if (!known) giveBack(db, "address", g.address);
  });
  return true;
}

/* -------------------------- Known browsers ---------------------------- */

export const BROWSER_COOKIE = "rp_browser";
export const BROWSER_DAYS = 180;

function isKnownBrowser(db: Db, token: string | null, email: string): boolean {
  if (!token || token.length > 200) return false;
  return Boolean(db.prepare("SELECT 1 FROM known_browsers b JOIN users u ON u.id = b.user_id WHERE b.token_hash = ? AND lower(u.email) = ? AND b.expires_at > ?").get(sha256(token), email, Date.now()));
}

/** After a correct password: remembers this browser for this account. Returns the cookie value to set. */
export function rememberBrowser(db: Db, token: string | null, userId: string, now = Date.now()): string {
  return tx(db, () => {
    db.prepare("DELETE FROM known_browsers WHERE expires_at <= ?").run(now);
    // One browser (a shared classroom computer) can be known to several accounts.
    const mine = token && token.length <= 200 && db.prepare("SELECT 1 FROM known_browsers WHERE token_hash = ?").get(sha256(token)) ? token : newToken();
    db.prepare("INSERT INTO known_browsers (token_hash, user_id, expires_at) VALUES (?, ?, ?) ON CONFLICT (token_hash, user_id) DO UPDATE SET expires_at = excluded.expires_at").run(sha256(mine), userId, now + BROWSER_DAYS * DAY);
    return mine;
  });
}
