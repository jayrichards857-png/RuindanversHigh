import { getDb } from "@/server/db";
import { checkSameSite, handle, readJson, signedIn, visitor } from "@/server/http";
import { signInWithPassword } from "@/server/sign-in";

export const runtime = "nodejs";

/** Email and password sign-in for real schools. The school code only picks the school. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  return signedIn(req, await signInWithPassword(getDb(), await readJson(req), visitor(req)));
});
