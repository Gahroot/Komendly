"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AD_GOALS, type AdGoalValue, type Extraction } from "@/lib/ads/contracts";
import { GOAL_PLAIN } from "@/lib/ads/run-labels";
import { cn } from "@/lib/utils";
import { PainListEditor } from "./pain-list-editor";
import type { SummaryDraft } from "./confirm-summary";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {children}
    </div>
  );
}

/** Everything the owner can fix, in plain words. Only drawn after "Change something" is tapped. */
export function ConfirmChanges({ draft, sources, onChange, onDone, landingError }: { draft: SummaryDraft; sources: Extraction["pains"]; onChange: <K extends keyof SummaryDraft>(key: K, value: SummaryDraft[K]) => void; onDone: () => void; landingError?: string | null }) {
  return (
    <section aria-label="Change something" data-testid="confirm-changes" className="space-y-5 rounded-2xl border bg-card/80 p-5 shadow-sm backdrop-blur">
      <Field id="offer" label="What you sell">
        <Textarea id="offer" rows={3} maxLength={500} value={draft.mainOffer} onChange={(e) => onChange("mainOffer", e.target.value)} />
      </Field>
      <Field id="audience" label="Who it's for">
        <Textarea id="audience" rows={3} maxLength={500} value={draft.audience} onChange={(e) => onChange("audience", e.target.value)} />
      </Field>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">What your customers worry about</p>
        <p className="text-xs text-muted-foreground">Each ad starts from one of these, taken from your website and reviews.</p>
        <PainListEditor value={draft.pains} sources={sources} onChange={(p) => onChange("pains", p)} />
      </div>
      <Field id="landing" label="The page your ads send people to" hint="Where people land when they tap an ad, like mybakery.com/cakes.">
        <Input id="landing" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={draft.landingPage} onChange={(e) => onChange("landingPage", e.target.value)} aria-invalid={Boolean(landingError)} aria-describedby={landingError ? "landing-error" : undefined} />
        {landingError && <p id="landing-error" role="alert" className="text-sm text-destructive">{landingError}</p>}
      </Field>
      <div className="space-y-1.5">
        <p id="goal-label" className="text-sm font-medium">What your ads are for</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="goal-label">
          {AD_GOALS.map((g: AdGoalValue) => (
            <Button key={g} type="button" size="sm" role="radio" aria-checked={draft.goal === g} variant={draft.goal === g ? "default" : "outline"} className={cn("rounded-full")} onClick={() => onChange("goal", g)}>
              {GOAL_PLAIN[g]}
            </Button>
          ))}
        </div>
      </div>
      <Button type="button" variant="secondary" onClick={onDone}>Done</Button>
    </section>
  );
}
