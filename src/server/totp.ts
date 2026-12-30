/**
 * Six-digit codes from an authenticator app (TOTP, RFC 6238: SHA-1, 30
 * seconds), and the recovery codes for when the phone is lost.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const STEP_MS = 30_000;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function newTotpSecret(): string {
  let bits = "";
  for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, "0");
  return bits.match(/.{5}/g)!.map((x) => BASE32[parseInt(x, 2)]).join("");
}

function decode(secret: string): Buffer {
  const bits = [...secret].map((c) => BASE32.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2)));
}

export const stepAt = (ms: number) => Math.floor(ms / STEP_MS);

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", decode(secret)).update(counter).digest();
  const at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Which 30-second step this code belongs to, or null. Phones may be up to 30 seconds off. */
export function matchTotp(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  let found: number | null = null;
  for (const step of [stepAt(now) - 1, stepAt(now), stepAt(now) + 1]) {
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) found ??= step;
  }
  return found;
}

/** The address an authenticator app reads from the QR code. */
export const totpUri = (secret: string, account: string, school: string) =>
  `otpauth://totp/${encodeURIComponent(`HallTempo ${school}`)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(`HallTempo ${school}`)}`;

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"; // no i, l, o, 0 or 1

/** Ten codes of 16 characters (79 bits each), so a stolen hash can't be guessed back. */
export function newRecoveryCodes(): string[] {
  const one = () => {
    let out = "";
    while (out.length < 16) for (const b of randomBytes(24)) if (b < LETTERS.length * 8 && out.length < 16) out += LETTERS[b % LETTERS.length];
    return out.match(/.{4}/g)!.join("-");
  };
  return Array.from({ length: 10 }, one);
}

export const cleanRecoveryCode = (typed: string) => typed.toLowerCase().replace(/[^a-z0-9]/g, "");
