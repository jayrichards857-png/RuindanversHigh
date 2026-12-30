import type { Metadata } from "next";
import { HallTempoApp } from "@/components/app";

export const metadata: Metadata = {
  title: "HallTempo",
  description: "Choose your school, then request, approve and track hall passes.",
};

export default function AppPage() {
  return <HallTempoApp />;
}
