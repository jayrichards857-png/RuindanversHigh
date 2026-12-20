import type { Metadata } from "next";
import { RealPassApp } from "@/components/app";

export const metadata: Metadata = {
  title: "Interactive demo · RealPass",
  description: "Try RealPass as a student, teacher or administrator. Choose one of three fictional demo schools with simulated sensors.",
};

export default function DemoPage() {
  return <RealPassApp />;
}
