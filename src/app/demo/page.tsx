import type { Metadata } from "next";
import { RealPassApp } from "@/components/app";

export const metadata: Metadata = {
  title: "Interactive demo · RealPass",
  description: "Try RealPass as a student, teacher or administrator. Everything runs in your browser on simulated data.",
};

export default function DemoPage() {
  return <RealPassApp />;
}
