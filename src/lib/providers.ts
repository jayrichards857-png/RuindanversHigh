/**
 * Words shared by the server and the screens about Google and Clever: what
 * can go wrong, in plain English, with what to do about it.
 */
export type Provider = "google" | "clever";
export const PROVIDER_NAME: Record<Provider, string> = { google: "Google", clever: "Clever" };
/** Each asks for its own words on the button. */
export const SIGN_IN_BUTTON: Record<Provider, string> = { google: "Sign in with Google", clever: "Log in with Clever" };

/** Signing in ends back on the sign-in page with one of these codes. */
export const SIGN_IN_PROBLEM = {
  cancelled: "You stopped before the sign-in was finished. Nothing changed.",
  expired: "That took too long, or was finished in another browser. Please try again.",
  unavailable: "{name} didn't answer the way it should. Please try again in a few minutes, or use your password.",
  off: "This school doesn't use sign-in with {name} right now.",
  personal: "That is a personal Google account. Choose the Google account your school gave you.",
  "other-domain": "That {name} account belongs to a different organization. Choose the one your school gave you.",
  "no-account": "Nobody at this school has the email of that {name} account. Ask your school's office to add you to HallTempo.",
  invited: "You're invited, but haven't joined yet. Open the link in your invitation first. After that you can use {name}.",
  "not-linked": "HallTempo doesn't know this {name} account yet. Ask your school's office to update the list of people from {name}, or to send you a sign-in link.",
  "needs-password": "Your HallTempo account has no password yet, so we can't tell whether this {name} account is really yours. Ask your school's office for a link to set a password. Then try {name} again.",
  "which-school": "You're at more than one school that uses HallTempo. Enter the code of the school you want, then choose {name} there.",
  "other-account": "Your HallTempo account is linked to a different {name} account. Ask an administrator to unlink it.",
} as const;
export type SignInProblem = keyof typeof SIGN_IN_PROBLEM;

/** Connecting a school ends back in Settings with one of these. */
export const CONNECT_PROBLEM = {
  cancelled: "You stopped before it was finished. Nothing changed.",
  expired: "That took too long, or was finished in another browser. Please try again.",
  unavailable: "{name} didn't answer the way it should. Please try again in a few minutes.",
  personal: "That is a personal Google account. Use one from your school's Google Workspace.",
  "not-allowed": "The box that lets HallTempo see your list of people was not ticked. Try again and leave it ticked.",
  "not-admin": "That Google account can't see your school's list of people. Use a Google Workspace administrator's account, and check that the Admin SDK API is on.",
  "no-access": "Google didn't give lasting access. Try again.",
  "not-staff": "That Clever account doesn't run a school. Use the account of a school or district administrator.",
} as const;
export type ConnectProblem = keyof typeof CONNECT_PROBLEM;

export const problemText = (texts: Record<string, string>, code: string, provider: Provider) => (Object.hasOwn(texts, code) ? texts[code].replaceAll("{name}", PROVIDER_NAME[provider]) : `Something went wrong with ${PROVIDER_NAME[provider]}. Please try again.`);

/** What to do with the people in one Google folder (organizational unit). */
export const FOLDER_CHOICES = ["teacher", "monitor", "9", "10", "11", "12"] as const;
export type FolderChoice = (typeof FOLDER_CHOICES)[number];

/** A guess from the folder's name. Only ever shown as a suggestion. */
export function suggestChoice(path: string, now = new Date()): FolderChoice | null {
  const name = path.split("/").at(-1)!.toLowerCase();
  const grade = /(?:^|\D)(9|10|11|12)(?:th)?(?:\D|$)/.exec(name);
  // "Class of 2028": the school year ends in summer.
  const year = Number(/(?:^|\D)(20\d\d)(?:\D|$)/.exec(name)?.[1]);
  const endsIn = now.getUTCFullYear() + (now.getUTCMonth() >= 6 ? 1 : 0);
  if (year >= endsIn && year <= endsIn + 3) return String(12 - (year - endsIn)) as FolderChoice;
  if (grade && !year) return grade[1] as FolderChoice;
  if (/fresh/.test(name)) return "9";
  if (/sopho/.test(name)) return "10";
  if (/junior/.test(name)) return "11";
  if (/senior/.test(name)) return "12";
  return /teacher|faculty|instruct/.test(name) ? "teacher" : null;
}
