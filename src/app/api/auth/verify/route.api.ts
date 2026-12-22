import { getDb } from "@/server/db";
import { checkSameSite, handle, readJson, signedIn, visitor } from "@/server/http";
import { finishSecondStep } from "@/server/sign-in";

export const runtime = "nodejs";

/** The second step of signing in: a code from the authenticator app, or a recovery code. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  return signedIn(req, await finishSecondStep(getDb(), await readJson(req), visitor(req)));
});
