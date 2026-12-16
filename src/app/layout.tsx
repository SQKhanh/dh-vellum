import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/source-code-pro/400.css";
import "@fontsource/source-code-pro/500.css";
import "@fontsource/source-code-pro/600.css";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/features/shared/ThemeProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vellum - Programmable Corporate Treasury OS for Stellar",
  description:
    "Department sub-ledgers, role-segregated approvals, timelocks, and dual-oracle USD controls on Stellar Protocol 30.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const reqHeaders = await headers();
  const nonce = reqHeaders.get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <body data-csp-nonce={nonce ? "active" : "dev"}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
