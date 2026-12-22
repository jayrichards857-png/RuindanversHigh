/**
 * Encrypts the few secrets the server must be able to read back (two-step
 * keys, and tokens for connected services). Passwords and links are never
 * stored this way: those are hashed, and nobody can read them back.
 *
 * AES-256-GCM with REALPASS_SECRET_KEY, a key that lives outside the database,
 * so a copy of the database alone is not enough. `npm run keys:new` makes one.
 *
 * To replace the key: put the current one in REALPASS_SECRET_KEY_OLD and the
 * new one in REALPASS_SECRET_KEY, restart, and run `npm run keys:change`.
 * Everything is then saved with the new key and the old one can go.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";

const keyFrom = (v: string | undefined): Buffer | null => {
  const key = Buffer.from(v?.trim() ?? "", "base64");
  return key.length === 32 ? key : null;
};
const idOf = (key: Buffer) => createHash("sha256").update(key).digest("hex").slice(0, 8);

/** False when no key is set up. Features that need one then say so instead of storing a secret unprotected. */
export const secretsReady = () => keyFrom(process.env.REALPASS_SECRET_KEY) !== null;

/** `belongsTo` (such as the user's id) is sealed in: a value copied to another row can't be opened. */
export function encryptSecret(text: string, belongsTo: string): string {
  const key = keyFrom(process.env.REALPASS_SECRET_KEY);
  if (!key) throw new Error("REALPASS_SECRET_KEY is not set (32 random bytes, base64). Make one with: npm run keys:new");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(belongsTo));
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `v1.${idOf(key)}.${Buffer.concat([iv, c.getAuthTag(), data]).toString("base64url")}`;
}

export function decryptSecret(value: string, belongsTo: string): string {
  const [version, id, body] = value.split(".");
  const key = [process.env.REALPASS_SECRET_KEY, process.env.REALPASS_SECRET_KEY_OLD].map(keyFrom).find((k) => k && idOf(k) === id);
  if (version !== "v1" || !key) throw new Error("A stored secret was made with a REALPASS_SECRET_KEY this server doesn't have.");
  const raw = Buffer.from(body, "base64url");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12)).setAAD(Buffer.from(belongsTo)).setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

/** Where secrets are kept: the table, its column, and the column a value belongs to. */
const KEPT = [
  { table: "users", column: "totp_secret", owner: "id" },
  { table: "users", column: "totp_pending", owner: "id" },
  { table: "connections", column: "refresh_token", owner: "school_id || ':' || provider" },
];

/** Saves every secret again with the current key. Needs the database owner, because it goes through every school. */
export async function changeKey(owner: Db): Promise<number> {
  const key = keyFrom(process.env.REALPASS_SECRET_KEY);
  if (!key) throw new Error("REALPASS_SECRET_KEY is not set.");
  let changed = 0;
  await owner.tx(null, async (t) => {
    for (const { table, column, owner: of } of KEPT) {
      const old = await t.all<{ of: string; value: string }>(`SELECT ${of} AS of, ${column} AS value FROM ${table} WHERE ${column} NOT LIKE $1 FOR UPDATE`, [`v1.${idOf(key)}.%`]);
      for (const r of old) changed += await t.run(`UPDATE ${table} SET ${column} = $2 WHERE ${of} = $1`, [r.of, encryptSecret(decryptSecret(r.value, r.of), r.of)]);
    }
  });
  return changed;
}
