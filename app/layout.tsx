import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Runbook deploy: playbooks, corrections and a publish gate for operational agents",
  description:
    "A deployment harness for operational agents: an end-to-end work order agent, a versioned playbook, a correction loop, a regression gate before publish, and an honest measure of wrong-but-confident actions.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
