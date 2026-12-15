/**
 * Simulated Teacher Chat activity: fictional staff post short, ordinary
 * messages at a believable pace, and someone replies when the tester writes.
 * Messages never name a student based on camera or sensor data.
 */
import { CHAT_STAFF } from "./school";

export interface ScriptedMessage {
  author: string;
  text: string;
  /** Optional reply from another person a little later. */
  reply?: { author: string; text: string };
}

export const CHAT_SCRIPT: ScriptedMessage[] = [
  { author: "Mr. Brooks", text: "Copier on the third floor is jammed again. I put in a ticket.", reply: { author: "Mr. Kowalski", text: "Thanks. I'll use the library one for now." } },
  { author: "Ms. Bello", text: "Art room has extra poster paper if anyone needs it for projects." },
  { author: "Mrs. Molina", text: "Heads up: the east stairwell door is sticking. Facilities knows.", reply: { author: "Dr. Marsh", text: "Thanks, Teresa. They're coming this afternoon." } },
  { author: "Ms. Raman", text: "Can someone cover my door for two minutes? Running to the office.", reply: { author: "Ms. Davis", text: "Got it, I'm right across the hall." } },
  { author: "Mr. Tran", text: "Physics lab is running long today. My students may be a couple of minutes late to fourth." },
  { author: "Ms. Davis", text: "Reminder that grades for the unit test are due Friday." },
  { author: "Mr. Kowalski", text: "Wi-Fi on the third floor dropped for a minute. Seems back now.", reply: { author: "Mr. Brooks", text: "Same here, it's fine now." } },
  { author: "Mr. Okafor", text: "Has anyone seen the spare microscope cart? It isn't in 214." , reply: { author: "Mr. Tran", text: "It's in 318. I'll roll it back at lunch." } },
  { author: "Ms. Bello", text: "Hallway outside 131 is quiet now. The earlier crowd cleared out." },
  { author: "Mrs. Molina", text: "Second-floor girls' bathroom line is long again. Encouraging my class to use the first floor." },
  { author: "Ms. Raman", text: "Thanks to whoever restocked the paper towels on the first floor." },
  { author: "Mr. Brooks", text: "Does anyone have the link for the staff meeting slides?", reply: { author: "Dr. Marsh", text: "I'll repost it after this period." } },
];

export const QUICK_REPLIES = ["Got it, thanks.", "On my way.", "Sounds good.", "Thanks for the heads up.", "I can help with that."];

export function staffRole(author: string): string {
  return CHAT_STAFF.find((s) => s.name === author)?.role ?? "Staff";
}

export function initials(name: string): string {
  const parts = name.replace(/^(Mr|Mrs|Ms|Dr)\.\s+/, "").split(/\s+/);
  const title = name.match(/^(Mr|Mrs|Ms|Dr)\./)?.[1];
  // "Mr. Okafor" → "MO", "Dr. Marsh" → "DM"
  return ((title ? title[0] : parts[0]?.[0] ?? "") + (parts[parts.length - 1]?.[0] ?? "")).toUpperCase();
}
