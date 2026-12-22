import type { Metadata } from "next";
import { ResetPassword } from "@/components/reset-password";

export const metadata: Metadata = {
  title: "Choose a new password · RealPass",
  robots: { index: false },
};

export default function ResetPage() {
  return <ResetPassword />;
}
