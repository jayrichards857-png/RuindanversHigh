/**
 * Encrypts the few secrets the server must be able to read back (two-step
 * keys, and tokens for connected services). Passwords and links are never
 * stored this way: those are hashed, and nobody can read them back.
 *
 * AES-256-GCM with REALPASS_SECRET_KEY, a key that lives outside the database,
 * so a copy of the database alone is not enough. `npm run keys:new` makes one.
 *
 * To replace the key: put the current one in REALPASS_SECRET_KEY_OLD and the
 * new one in REALPASS_SECRET_KEY. Old values stay readable until they are
 * next saved.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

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
