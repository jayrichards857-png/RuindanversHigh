/**
 * Occupancy-based automatic approval for bathroom passes.
 *
 * A bathroom request is approved automatically only when every check passes:
 * automatic approval is on, school rules allow it, the bathroom has room, and
 * the occupancy reading is trustworthy. When the reading is missing or
 * unreliable, the school's configured fallback decides; HallTempo never treats
 * missing data as "the bathroom is empty".
 */
import { getDestination } from "./school";
import type { ResolvedPolicy } from "./policy";
import type { ConfidenceLevel, Settings } from "./types";

/** An anonymous occupancy reading for one bathroom at the moment of the request. */
export interface OccupancyReading {
  inside: number;
  capacity: number;
  accuracy: ConfidenceLevel;
}

export type AutoDecision =
  | { kind: "approve"; note: string }
  | { kind: "teacher"; code: "off" | "policy" | "limits" | "full" | "sensor"; note: string }
  | { kind: "wait"; note: string };

const RANK: Record<ConfidenceLevel, number> = { high: 3, medium: 2, low: 1, insufficient: 0 };

export const ACCURACY_LABEL: Record<ConfidenceLevel, string> = {
  high: "High accuracy",
  medium: "Medium accuracy",
  low: "Low accuracy",
  insufficient: "Not enough data",
};

/** Whether a sensor reading is accurate enough to trust for an automatic approval. */
export function readingTrusted(reading: OccupancyReading | undefined, settings: Settings): boolean {
  if (!reading) return false;
  return RANK[reading.accuracy] >= RANK[settings.autoApproval.minAccuracy];
}

/**
 * What happens to a routine bathroom request right now. Returns null for
 * destinations that are not bathrooms (they follow the ordinary policy).
 */
export function bathroomDecision(settings: Settings, policy: ResolvedPolicy, destinationId: string, reading?: OccupancyReading): AutoDecision | null {
  const dest = getDestination(destinationId);
  if (dest.kind !== "bathroom") return null;
  const a = settings.autoApproval;
  const name = dest.name;
  if (!a.enabled) return { kind: "teacher", code: "off", note: "Automatic bathroom approval is turned off, so a teacher decides." };
  if (policy.approval !== "auto") return { kind: "teacher", code: "policy", note: `School rules require a teacher to approve the ${name.toLowerCase()}.` };
  if (policy.approvalBlocks.length) return { kind: "teacher", code: "limits", note: `${policy.approvalBlocks[0].message} A teacher decides.` };

  if (!reading || !readingTrusted(reading, settings)) {
    const why = !reading
      ? "No occupancy reading is available"
      : reading.accuracy === "insufficient"
        ? "There isn't enough recent sensor data"
        : `The sensor count has ${ACCURACY_LABEL[reading.accuracy].toLowerCase()}`;
    if (a.whenSensorUnreliable === "passes-only") {
      return { kind: "approve", note: `${why}, so HallTempo checked pass limits only (${policy.activeAtDestination} of ${policy.destinationMax} passes in use) and approved it.` };
    }
    return { kind: "teacher", code: "sensor", note: `${why}, so HallTempo won't assume the bathroom has room. A teacher decides.` };
  }

  if (reading.inside >= reading.capacity) {
    const full = `The ${name.toLowerCase()} is full right now (about ${reading.inside} of ${reading.capacity} inside).`;
    return a.whenFull === "wait"
      ? { kind: "wait", note: `${full} Try another bathroom or ask again in a few minutes.` }
      : { kind: "teacher", code: "full", note: `${full} The request goes to a teacher.` };
  }
  return { kind: "approve", note: `Approved automatically: about ${reading.inside} of ${reading.capacity} inside and within school rules.` };
}
