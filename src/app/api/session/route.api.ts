import { currentSession, handle, json } from "@/server/http";

export const runtime = "nodejs";

/** Who is signed in, if anyone (no school records). */
export const GET = handle(async (req) => {
  const s = await currentSession(req);
  if (!s) return json({ signedIn: false });
  return json({ signedIn: true, userName: s.userName, role: s.role, schoolCode: s.schoolCode, schoolName: s.schoolName, demo: s.demo });
});
