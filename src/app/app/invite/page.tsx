import type { Metadata } from "next";
import { AcceptInvite } from "@/components/accept-invite";

export const metadata: Metadata = {
  title: "Accept your invitation · RealPass",
  robots: { index: false },
};

export default function InvitePage() {
  return <AcceptInvite />;
}
