import { accountInfo } from "@/server/account";
import { getDb } from "@/server/db";
import { handle, json, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** Your own account: password, two-step sign-in, and where you are signed in. */
export const GET = handle(async (req) => json(await accountInfo(getDb(), await requireSession(req, { beforeTwoStep: true }))));
