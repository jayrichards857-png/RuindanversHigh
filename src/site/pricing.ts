export interface Plan {
  id: "starter" | "school" | "campus";
  name: string;
  price: number;
  students: string;
  forWho: string;
  inherits?: string;
  features: string[];
}

/** Proposed launch pricing, per school, billed monthly. */
export const PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    price: 250,
    students: "Up to 500 students",
    forWho: "Smaller schools getting off paper passes.",
    features: ["The complete core platform", "Standard onboarding", "Standard support"],
  },
  {
    id: "school",
    name: "School",
    price: 500,
    students: "Up to 1,000 students",
    forWho: "Most middle and high schools.",
    inherits: "Everything in Starter, plus",
    features: ["Expanded reporting and exports", "Advanced policy configuration", "Individual student exceptions", "Supported sensor integrations", "Guided onboarding"],
  },
  {
    id: "campus",
    name: "Campus",
    price: 1000,
    students: "Up to 2,500 students",
    forWho: "Large schools and multi-building campuses.",
    inherits: "Everything in School, plus",
    features: ["Multi-building management", "Expanded administrator permissions", "Advanced reporting", "Additional integrations", "Dedicated implementation", "Priority support"],
  },
];

/** Included in every plan. */
export const CORE: string[] = [
  "Digital passes for students, teachers and administrators",
  "Automatic bathroom approvals that check school rules and room inside",
  "Teacher approvals, denials and return confirmation",
  "Bathroom availability and busy levels from active passes (from doorway sensors on School and Campus)",
  "Overdue reminders and follow-up alerts",
  "Pass limits, closures and time limits",
  "Staff dashboards and Teacher Chat",
  "Change history for every staff action",
];

/** Rows for the comparison table: which plans include each item. */
export const COMPARE: { label: string; plans: Plan["id"][] }[] = [
  { label: "Complete core platform", plans: ["starter", "school", "campus"] },
  { label: "Automatic bathroom approvals", plans: ["starter", "school", "campus"] },
  { label: "Onboarding", plans: [] },
  { label: "Expanded reporting and exports", plans: ["school", "campus"] },
  { label: "Advanced policy configuration", plans: ["school", "campus"] },
  { label: "Individual student exceptions", plans: ["school", "campus"] },
  { label: "Supported sensor integrations", plans: ["school", "campus"] },
  { label: "Multi-building management", plans: ["campus"] },
  { label: "Expanded permissions", plans: ["campus"] },
  { label: "Advanced reporting", plans: ["campus"] },
  { label: "Additional integrations", plans: ["campus"] },
  { label: "Support", plans: [] },
];

export const ONBOARDING: Record<Plan["id"], string> = { starter: "Standard", school: "Guided", campus: "Dedicated implementation" };
export const SUPPORT: Record<Plan["id"], string> = { starter: "Standard", school: "Standard", campus: "Priority" };
