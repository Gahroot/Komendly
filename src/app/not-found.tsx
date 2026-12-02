import { HomeAction, StatusPage } from "@/components/ui/status-page";
import "@/components/studio/studio.css";

// `absolute`: the site title template would otherwise add " | Komendly".
export const metadata = { title: { absolute: "Page not found" } };

/** One plain line and one button: "Back to my ads" for a signed-in ads customer, "Go home" for everyone else. */
export default function NotFound() {
  return (
    <StatusPage standalone image="/brand/ozzy-explorer-focused.png" title="Ozzy can't find that page" message="The link may be old, or typed a little differently. Let's get you back.">
      <HomeAction />
    </StatusPage>
  );
}
