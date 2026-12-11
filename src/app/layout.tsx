import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Anchorline Capital — AI Pilot Dashboard",
  description: "Autonomous news-driven paper-trading pilot",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
