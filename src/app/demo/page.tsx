import type { Metadata } from "next";
import { HallTempoApp } from "@/components/app";

export const metadata: Metadata = {
  title: "Interactive demo · HallTempo",
  description: "Try HallTempo as a student, teacher or administrator. Choose one of three fictional demo schools with simulated sensors.",
};

export default function DemoPage() {
  return <HallTempoApp />;
}
