import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Music Stand",
  robots: { index: false, follow: false },
  // Opened from an iPhone/iPad home screen icon, the stand fills the whole screen.
  appleWebApp: { capable: true, title: "Music Stand", statusBarStyle: "black-translucent" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
