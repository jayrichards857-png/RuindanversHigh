import type { Role, SignInRules } from "./types";

/**
 * How long someone may do nothing before they are signed out, and who must use
 * two-step sign-in. Administrators can change both in School settings.
 */
export const DEFAULT_SIGN_IN: SignInRules = { idleMinutes: { student: 120, teacher: 240, monitor: 240, admin: 60 }, twoStep: "off" };

/** What a new school starts with. One stolen administrator password would open every student's records. */
export const NEW_SCHOOL_SIGN_IN: SignInRules = { ...DEFAULT_SIGN_IN, twoStep: "admins" };

export const IDLE_CHOICES = [15, 30, 60, 120, 240, 720] as const;

export const signInRules = (saved: Partial<SignInRules> | null | undefined): SignInRules => ({
  idleMinutes: { ...DEFAULT_SIGN_IN.idleMinutes, ...saved?.idleMinutes },
  twoStep: saved?.twoStep ?? DEFAULT_SIGN_IN.twoStep,
});

export const twoStepRequired = (rules: SignInRules, role: Role) => (rules.twoStep === "admins" && role === "admin") || (rules.twoStep === "staff" && role !== "student");

export const idleText = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`);
export const TWO_STEP_TEXT: Record<SignInRules["twoStep"], string> = { off: "Each person's choice", admins: "Required for administrators", staff: "Required for all staff" };
