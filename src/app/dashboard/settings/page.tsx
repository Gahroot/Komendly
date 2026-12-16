"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { User, Mail, Loader2, Check } from "lucide-react";
import { useUser } from "@/hooks/useUser";
import { PageHeader } from "@/components/ui/page-header";
import { InlineError } from "@/components/ui/inline-error";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { FIRST_VIDEO_OFFER } from "@/lib/first-video-offer";
import { useAdsWorkspace } from "@/hooks/useAdsWorkspace";
import { getPlan, planDisplayName, usageMeter } from "@/lib/ads/billing-config";
import { billingHomeHref } from "@/lib/ads/plan-checkout";
import Link from "next/link";

export default function SettingsPage() {
  const { user, isLoading: userLoading, refresh } = useUser();
  const { data: ads, error: adsError } = useAdsWorkspace();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.name) {
      setName(user.name);
    }
  }, [user?.name]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(false);

    try {
      const response = await fetch("/api/auth/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "We couldn't save your name. Please try again.");
      }

      setSuccess(true);
      refresh();
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn't save your name. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  // Testimonial fields only for people who really have a testimonial plan or bought testimonial videos; an ads-only customer never sees "Plan: None".
  const testimonialPlan = ["starter", "pro", "enterprise"].includes(user?.plan ?? "");
  const legacyActive = user?.subscriptionStatus === "active" && testimonialPlan;
  const ozzyMonthly =
    user?.ozzyPlan?.active && user.ozzyPlan.testimonialsPerMonth > 0
      ? { name: user.ozzyPlan.name, videos: user.ozzyPlan.testimonialsPerMonth, status: user.ozzyPlan.subscriptionStatus }
      : ads?.isPaid && (ads.plan === "agency" || ads.plan === "scale")
        ? { name: ads.plan === "agency" ? "Agency" : "Scale", videos: ads.plan === "agency" ? 3 : 1, status: "active" }
        : null;
  const tp = user?.testimonialPurchases;
  const packName = tp
    ? tp.hasLaunchKit && tp.hasVideoPack
      ? "Video packs"
      : tp.hasVideoPack
        ? "5-video pack"
        : tp.hasLaunchKit
          ? FIRST_VIDEO_OFFER.name
          : tp.oneTimeCount > 0 || (user?.bonusMinutes ?? 0) > 0
            ? "Extra videos"
            : null
    : (user?.bonusMinutes ?? 0) > 0
      ? FIRST_VIDEO_OFFER.name
      : null;
  const showTestimonials = legacyActive || Boolean(ozzyMonthly) || (Boolean(packName) && (user?.bonusMinutes ?? 0) > 0);
  const testimonialPlanLabel = legacyActive
    ? (user!.plan[0]?.toUpperCase() ?? "") + user!.plan.slice(1)
    : ozzyMonthly
      ? `Ozzy ${ozzyMonthly.name} (${ozzyMonthly.videos}/mo)`
      : (packName ?? FIRST_VIDEO_OFFER.name);
  const testimonialStatusLabel = legacyActive
    ? "Active"
    : ozzyMonthly
      ? ozzyMonthly.status === "past_due"
        ? "Payment due"
        : "Active"
      : "One-time purchase";
  const testimonialStatusActive = legacyActive || (Boolean(ozzyMonthly) && ozzyMonthly?.status !== "past_due");
  const billingHref = billingHomeHref({ paidOzzyPlan: Boolean(ads?.isPaid), legacyTestimonialPlan: legacyActive, testimonialMinutes: user?.bonusMinutes ?? 0 });

  if (userLoading) {
    return <PageSkeleton layout="list" count={2} className="max-w-3xl" />;
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Your name and account details." />

      {error && <InlineError message={error} />}

      {success && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-[oklch(0.84_0.14_78/0.45)] bg-[oklch(0.84_0.14_78/0.1)] p-3 text-sm text-[var(--studio-gold)]">
          <Check className="h-5 w-5 flex-shrink-0" />
          <span>Profile updated successfully</span>
        </div>
      )}

      <Card >
        <CardHeader>
          <CardTitle className="text-foreground flex items-center gap-2">
            <User aria-hidden className="h-5 w-5 text-[var(--studio-gold)]" />
            Profile Information
          </CardTitle>
          <CardDescription>Update your account details</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email" className="text-muted-foreground">
                Email
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email"
                  type="email"
                  value={user?.email || ""}
                  disabled
                  className="h-11 pl-10 text-muted-foreground"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Email cannot be changed
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="name" className="text-muted-foreground">
                Name
              </Label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  className="h-11 pl-10"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={saving || name === user?.name}
              className="spellbar__cta h-11 rounded-xl px-5 font-semibold"
            >
              {saving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save Changes"
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card >
        <CardHeader>
          <CardTitle className="text-foreground">Account Information</CardTitle>
          <CardDescription>Your plan and credits</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex justify-between items-center gap-4">
            <span className="text-muted-foreground">Ozzy plan</span>
            <span className="text-foreground font-semibold text-right">{ads ? (ads.isPaid ? (getPlan(ads.plan) ? planDisplayName(getPlan(ads.plan)!) : "Paid plan") : "Free trial") : adsError ? "Open Billing to see it" : "…"}</span>
          </div>
          <div className="flex justify-between items-center gap-4">
            <span className="text-muted-foreground">{ads && usageMeter(ads.plan, ads.balance) ? "Usage this month" : "Credits left"}</span>
            <span className="text-foreground font-semibold tabular-nums text-right">{ads ? (usageMeter(ads.plan, ads.balance)?.label ?? ads.balance) : "…"}</span>
          </div>
          {showTestimonials && (
            <>
              <div className="flex justify-between items-center gap-4">
                <span className="text-muted-foreground">Testimonial videos plan</span>
                <span className="text-foreground font-semibold text-right">
                  {testimonialPlanLabel}
                </span>
              </div>
              <div className="flex justify-between items-center gap-4">
                <span className="text-muted-foreground">Testimonial videos status</span>
                <span className={`font-semibold ${testimonialStatusActive ? "text-[var(--success)]" : "text-muted-foreground"}`}>
                  {testimonialStatusLabel}
                </span>
              </div>
            </>
          )}
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Member Since</span>
            <span className="text-foreground">
              {user?.createdAt
                ? new Date(user.createdAt).toLocaleDateString("en-US", {
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })
                : "-"}
            </span>
          </div>
          <Link href={billingHref} className="inline-flex h-11 items-center text-sm font-medium text-[var(--studio-gold)] underline-offset-4 hover:underline">
            See your plan and billing
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
