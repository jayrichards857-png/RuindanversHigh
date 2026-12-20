import type { Metadata } from "next";
import { RealPassApp } from "@/components/app";

export const metadata: Metadata = {
  title: "RealPass",
  description: "Choose your school, then request, approve and track hall passes.",
};

export default function AppPage() {
  return <RealPassApp />;
}
