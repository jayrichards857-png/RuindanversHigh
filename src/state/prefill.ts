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
