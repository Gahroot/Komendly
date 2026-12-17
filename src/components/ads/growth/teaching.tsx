"use client";

import { useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { blockerInsights, factIssue, recurringTopics, type TeachingRow, type TeachingTopic } from "@/lib/owner-growth/teaching";
import { cn } from "@/lib/utils";
import { FOCUS } from "./growth-items";

type TeachingProps = { history: TeachingRow[]; facts: string[]; onApprove: (fact: string) => Promise<boolean> };
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const summary = cn("flex min-h-11 cursor-pointer items-center gap-2 rounded scroll-my-28 hover:text-primary [details[open]>&>svg]:rotate-180", FOCUS);
const button = "h-auto min-h-11 max-w-full scroll-my-28 whitespace-normal transition-colors motion-reduce:transition-none focus-visible:ring-ring";

export function Teaching({ history, facts, onApprove }: TeachingProps) {
  const topics = recurringTopics(history, facts);
  const insights = blockerInsights(history);
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid items-start gap-4 text-sm lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <details className="min-w-0 rounded-2xl border border-border bg-card px-4 py-2 text-card-foreground">
        <summary className={summary}>
          <span className="flex flex-1 flex-wrap items-baseline gap-x-3">
            <span className="font-display text-xl">Teach Ozzy once</span>
            <span className="tabular-nums text-muted-foreground">{topics.length ? count(topics.length, "repeat topic") : "No repeats yet"}</span>
          </span>
          <ChevronDown aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        </summary>
        {topics.length === 0 ? (
          <p className="pb-3 text-muted-foreground">When two verified questions cover the same topic, you can give Ozzy one answer to use in future replies.</p>
        ) : topics.map((topic, i) => (
          <Suggestion key={topic.key} topic={topic} first={i === 0} facts={facts} busy={busy} setBusy={setBusy} onApprove={onApprove} />
        ))}
      </details>
      <details className="min-w-0 rounded-2xl border border-border bg-card px-4 py-2 text-card-foreground">
        <summary className={summary}>
          <span className="flex flex-1 flex-wrap items-baseline gap-x-3">
            <span className="font-display text-xl">Buyer blockers</span>
            <span className="tabular-nums text-muted-foreground">{insights.total ? `${insights.reported} reported` : "No questions yet"}</span>
          </span>
          <ChevronDown aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        </summary>
        {!insights.total ? (
          <p className="pb-3 text-muted-foreground">Verified questions will show up here with buyer feedback and any linked purchases.</p>
        ) : (
          <div className="space-y-3 border-t border-border py-3">
            <p>{insights.reported
              ? `${count(insights.reported, "question")} with a reported blocker. ${insights.reportedLinked} linked to a purchase.`
              : "No one reported a blocker. Price questions alone don’t count."}</p>
            <table className="w-full table-fixed text-right tabular-nums [overflow-wrap:anywhere]">
              <caption className="sr-only">Verified questions by buyer feedback and purchase link</caption>
              <thead className="text-xs text-muted-foreground">
                <tr><th scope="col" className="w-2/5 text-left font-medium">Feedback</th><th scope="col" className="font-medium">Questions</th><th scope="col" className="font-medium">With purchase</th></tr>
              </thead>
              <tbody>
                {insights.rows.map(row => (
                  <tr key={row.label} className="border-b border-border">
                    <th scope="row" className="py-2 text-left font-normal">{row.label}</th><td>{row.count}</td><td>{row.linked}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-medium"><th scope="row" className="pt-2 text-left">All questions</th><td className="pt-2">{insights.total}</td><td className="pt-2">{insights.linked}</td></tr></tfoot>
            </table>
            <p className="text-xs text-muted-foreground">Counts are questions, not unique buyers. A purchase link doesn’t tell us what caused a sale.</p>
          </div>
        )}
      </details>
    </div>
  );
}

function Suggestion({ topic, first, facts, busy, setBusy, onApprove }: Omit<TeachingProps, "history"> & {
  topic: TeachingTopic; first: boolean; busy: boolean; setBusy: (value: boolean) => void;
}) {
  const id = useId();
  const heading = useRef<HTMLElement>(null);
  const [answer, setAnswer] = useState(topic.draft);
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<"editing" | "declined" | "saving" | "saved" | "failed">("editing");
  const issue = factIssue(answer, facts);
  const saved = state === "saved";
  const declined = state === "declined";

  async function approve() {
    if (busy || issue || !confirmed || saved || declined) return;
    setState("saving");
    setBusy(true);
    try {
      if (await onApprove(answer.trim())) {
        setState("saved");
        heading.current?.focus();
      } else setState("failed");
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details open={first && !topic.relatedFact} className="border-t border-border">
      <summary ref={heading} className={cn(summary, "flex-wrap gap-y-0 py-2")}>
        <span className="font-medium">{topic.title}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{count(topic.count, "question")}</span>
        {topic.handoffs > 0 && <span className="text-xs tabular-nums text-primary">{count(topic.handoffs, "handoff")}</span>}
        <span className="ml-auto text-xs text-muted-foreground">{saved ? "Added to brief" : declined ? "Declined" : topic.relatedFact && "Related fact in brief"}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0" />
      </summary>
      <div className="space-y-3 pb-3">
        <div role="status" className="empty:sr-only">
          {saved && <p className="break-words">Ozzy can now use this fact: {answer.trim()}</p>}
          {declined && <p>Skipped for this visit. Your brief hasn’t changed.</p>}
          {state === "saving" && "Adding to Ozzy’s brief…"}
          {state === "failed" && "Couldn’t confirm the save. Check the brief before trying again."}
        </div>
        {declined && <Button type="button" variant="secondary" className={button} onClick={() => setState("editing")}>Review again</Button>}
        {!saved && !declined && <>
          <ul aria-label="Visitor questions" className="space-y-2 border-l-2 border-border pl-3">
            {topic.evidence.map((row, i) => (
              <li key={i}>
                <p className="text-xs text-muted-foreground">Visitor{row.handoff && " (handed to you)"}{row.at && `, ${row.at.slice(0, 10)}`}</p>
                <blockquote dir="auto" className="[overflow-wrap:anywhere]">{row.message}</blockquote>
              </li>
            ))}
          </ul>
          {topic.relatedFact && <p className="break-words text-muted-foreground">Already in the brief: {topic.relatedFact}</p>}
          <div className="space-y-1.5">
            <label htmlFor={id} className="font-medium">Suggested answer for Ozzy</label>
            <Textarea id={id} value={answer} readOnly={state === "saving"} aria-describedby={`${id}-hint`}
              className="scroll-my-28 border-muted-foreground motion-reduce:transition-none focus-visible:ring-ring"
              onChange={e => { setAnswer(e.target.value); setConfirmed(false); setState("editing"); }} />
            <p id={`${id}-hint`} aria-live="polite" className="text-xs text-muted-foreground">{issue ?? "Use your own facts, not visitor claims. Leave out prices."}</p>
          </div>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" checked={confirmed} disabled={!!issue || busy} onChange={e => setConfirmed(e.target.checked)} className={cn("size-5 shrink-0 scroll-my-28 accent-primary", FOCUS)} />
            I confirm this is true and Ozzy may use it in future replies.
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className={button} disabled={!!issue || !confirmed || busy} onClick={approve}>Add to brief</Button>
            <Button type="button" className={button} variant="ghost" disabled={busy}
              onClick={() => { setConfirmed(false); setState("declined"); heading.current?.focus(); }}>Decline</Button>
          </div>
        </>}
      </div>
    </details>
  );
}
