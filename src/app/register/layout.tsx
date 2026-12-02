import type { Metadata } from "next";
import { TestiStudio } from "@/components/testimonials/testi-studio";

export const metadata: Metadata = {
  title: "Create your account",
  robots: { index: false, follow: true },
  description: "Create your free Komendly account. Paste your website and Ozzy makes ready-to-run ads from it. No card needed.",
  openGraph: {
    title: "Create your account",
    description: "Paste your website and Ozzy makes ready-to-run ads from it",
    type: "website",
  },
  twitter: {
    title: "Create your account",
    description: "Paste your website and Ozzy makes ready-to-run ads from it",
    card: "summary_large_image",
  },
};

export default function RegisterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <TestiStudio>{children}</TestiStudio>;
}
