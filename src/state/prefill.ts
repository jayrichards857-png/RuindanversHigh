/**
 * Tiny hand-off so a destination chosen on the student dashboard arrives
 * preselected on the Request a Pass screen (the hash carries only the view).
 */
let prefill: string | null = null;

export function setPrefillDestination(id: string) {
  prefill = id;
}

export function peekPrefillDestination() {
  return prefill;
}

export function clearPrefillDestination() {
  prefill = null;
}

/**
 * Same hand-off for sub-sections: "open Settings on the Bathrooms section",
 * "open Policies on Student exceptions". Read once by the target view.
 */
const sections = new Map<string, string>();

export function openSection(view: string, section: string) {
  sections.set(view, section);
}

export function takeSection<T extends string>(view: string, fallback: T): T {
  const s = sections.get(view);
  sections.delete(view);
  return (s as T) ?? fallback;
}
