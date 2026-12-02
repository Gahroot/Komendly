import type { Metadata } from "next";

// The page is a client component, so its title lives here. `absolute`: no " | Komendly" suffix.
export const metadata: Metadata = { title: { absolute: "Settings" } };

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
