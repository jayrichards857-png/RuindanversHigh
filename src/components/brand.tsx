/** HallTempo mark: a rounded pass ticket with a check. Shared by the app and the website. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" className={className} aria-hidden>
      <rect width="36" height="36" rx="10" fill="#1f63e0" />
      <path d="M9 12.5a2.5 2.5 0 0 1 2.5-2.5h13a2.5 2.5 0 0 1 2.5 2.5v2.2a3.3 3.3 0 0 0 0 6.6v2.2a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 9 23.5v-2.2a3.3 3.3 0 0 0 0-6.6Z" fill="#fff" />
      <path d="m14 18.2 2.6 2.6 5.4-5.6" fill="none" stroke="#1f63e0" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
