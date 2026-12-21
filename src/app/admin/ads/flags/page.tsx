import { PILOT_SEND_FLAG } from "@/lib/owner-growth/contracts";
import { CAPTAIN_SALES_FLAG } from "@/lib/captain/contracts";
import { GIVEAWAY_EMAILS_FLAG } from "@/lib/ads/giveaway-config";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/prisma";
import { getAdminUser } from "@/lib/ads/billing-auth";
import { AdminAdsShell } from "../_components/admin-ads-shell";
import { PostActionButton } from "../_components/post-action-button";

export const dynamic = "force-dynamic";

const FLAGS = [
  { key: PILOT_SEND_FLAG, label: "Komendly website replies", description: "One first reply per verified pricing question, within the owner’s approved limit. No follow-ups or other workspaces." },
  { key: "ezmotion", label: "EZ Motion", description: "Animated (motion) ad generation." },
  { key: "meta_publish", label: "Meta publishing", description: "Let paid workspaces publish ads to Meta." },
  { key: CAPTAIN_SALES_FLAG, label: "Ozzy sales launches", description: "Captain Ozzy may launch an owner-approved SALES campaign (purchases, Meta pixel) in the customer's own ad account. One workspace: add sys_ozzy_captain_sales:<workspaceId>. OFF = purchase launches are refused." },
  { key: "lifecycle_email", label: "Lifecycle emails", description: "Engine sends the post-sign-up / post-trial email sequence (preview at Admin > Emails)." },
  { key: "growth_weekly_review", label: "Weekly ecosystem review email", description: "Monday cron emails the owner a plain-English growth ecosystem report and suspends growth systems with 500+ actions and no sign-ups. OFF = nothing is sent or changed." },
  { key: GIVEAWAY_EMAILS_FLAG, label: "Giveaway emails", description: "Entry confirmation, the winner and everyone-else emails after the draw, and one reminder before the $97 offer ends. OFF = no giveaway email is sent to anyone." },
  { key: "reels_first_approved", label: "First reel approved", description: "Kly holds its very first reel until this is on. Watch the reel from the founder alert email first. After the first reel posts, this flag no longer matters." },
] as const;

export default async function AdminAdsFlagsPage() {
  if (!(await getAdminUser())) return null;
  const rows = await prisma.adsFeatureFlag.findMany();
  const enabled = new Map(rows.map((r) => [r.key, r.enabled]));
  return (
    <AdminAdsShell title="Feature flags" description="Switches read by the app and the engine.">
      <div className="grid gap-4 md:grid-cols-2">
        {FLAGS.map((f) => {
          const on = enabled.get(f.key) ?? false;
          return (
            <Card key={f.key}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">{f.label}<Badge variant={on ? "default" : "secondary"}>{on ? "on" : "off"}</Badge></CardTitle>
                <CardDescription>{f.description} <span className="font-mono">({f.key})</span></CardDescription>
              </CardHeader>
              <CardContent>
                <PostActionButton url="/api/admin/ads/flags" body={{ key: f.key, enabled: !on }} label={on ? "Turn off" : "Turn on"} variant={on ? "outline" : "default"}
                  confirm={{ title: `${on ? "Disable" : "Enable"} ${f.label}?`, description: f.key === PILOT_SEND_FLAG
                    ? (on ? "Stop new Komendly website replies. The owner’s rule stays saved." : "Allow real replies for Komendly only, under the active owner rule. This does not enable follow-ups.")
                    : "This takes effect for every workspace immediately." }} />
              </CardContent>
            </Card>
          );
        })}
      </div>
    </AdminAdsShell>
  );
}
