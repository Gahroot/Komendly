"use client";
// Captain's cards. Every number arrives formatted by the tool that read it; the UI never computes or invents one.
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Ban, Check, Circle, Clock, Film, ImageOff, Info, Loader2, Megaphone, Scissors, Sparkles, Star, Target, Eye, PencilLine, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { APP_PAGES, type CaptainBlock } from "@/lib/captain/contracts";
import { openGoogleConnect } from "../google-connect";
import { EvidenceChip } from "./evidence";
import { AD_BADGE_LABEL, formatDay, isExternal, safeHref, SOURCE_LABEL } from "./format";
import { ProposalCard } from "./proposal";
import "./captain.css";

type Of<K extends CaptainBlock["kind"]> = Extract<CaptainBlock, { kind: K }>;

function BlockHeader({ title, range, source }: { title: string; range?: { label: string; since: string; until: string }; source?: keyof typeof SOURCE_LABEL }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h3 className="text-[15px] font-semibold text-foreground">{title}</h3>
      {(range || source) && (
        <p className="text-[13px] text-muted-foreground">
          {range && <span title={`${formatDay(range.since)} to ${formatDay(range.until)}`}>{range.label}</span>}
          {range && source ? `, ${lowerFirst(SOURCE_LABEL[source])}` : source ? SOURCE_LABEL[source] : null}
        </p>
      )}
    </div>
  );
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

const DELTA_ICON = { good: ArrowUpRight, bad: ArrowDownRight, neutral: ArrowRight } as const;

export function MetricsBlock({ b }: { b: Of<"metrics"> }) {
  return (
    <section className="cpt-card space-y-3 p-3 sm:p-4" aria-label={b.title} data-block="metrics">
      <BlockHeader title={b.title} range={b.range} source={b.source} />
      <dl className="cpt-metrics">
        {b.items.map((it) => {
          const tone = it.deltaTone ?? "neutral";
          const Icon = DELTA_ICON[tone];
          const unknown = it.evidence === "unknown";
          return (
            <div key={it.label} className="flex min-w-0 flex-col gap-1.5 px-3 py-3">
              <dt className="text-[13px] leading-5 text-muted-foreground">{it.label}</dt>
              <dd className={`cpt-num text-[26px] leading-tight font-semibold tracking-tight ${unknown ? "text-muted-foreground" : "text-foreground"}`}>{it.value}</dd>
              {it.delta && (
                <dd className={`cpt-num flex items-start gap-1 text-[13px] leading-5 ${tone === "good" ? "cpt-tone-good" : tone === "bad" ? "cpt-tone-bad" : "text-muted-foreground"}`}>
                  <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{tone !== "neutral" && <span className="sr-only">{tone === "good" ? "Better: " : "Worse: "}</span>}{it.delta}</span>
                </dd>
              )}
              <dd><EvidenceChip level={it.evidence} /></dd>
              {it.hint && <dd className="text-[12.5px] leading-5 text-muted-foreground">{it.hint}</dd>}
            </div>
          );
        })}
      </dl>
      {b.coverage && !b.coverage.complete && (
        <p className="cpt-notice flex items-start gap-2 rounded-r-lg px-3 py-2 text-[13px] leading-5" data-tone="warning">
          <AlertTriangle className="cpt-tone-wait mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Some data didn&apos;t load, so treat these totals as a minimum.{b.coverage.note ? ` ${b.coverage.note}` : ""}</span>
        </p>
      )}
    </section>
  );
}

export function TableBlock({ b }: { b: Of<"table"> }) {
  return (
    <section className="cpt-card space-y-3 p-3 sm:p-4" aria-label={b.title} data-block="table">
      <BlockHeader title={b.title} range={b.range} source={b.source} />
      {b.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rows for this period.</p>
      ) : (
        <>
        {/* Phones: one stacked row per line item, so every column (budgets, today's spend) is visible without sideways scrolling. */}
        <ul className="divide-y divide-border sm:hidden" data-testid="table-stacked">
          {b.rows.map((r, i) => (
            <li key={i} className="py-2.5 first:pt-0">
              <p className="text-sm font-semibold break-words text-foreground">{r[b.columns[0]!.key] || "Not set"}</p>
              <dl className="mt-1 space-y-0.5">
                {b.columns.slice(1).map((c) => (
                  <div key={c.key} className="flex items-baseline justify-between gap-3 text-[13.5px] leading-5">
                    <dt className="shrink-0 text-muted-foreground">{c.label}</dt>
                    <dd className={`min-w-0 text-right break-words text-foreground ${c.align === "right" ? "cpt-num" : ""}`}>{r[c.key] || "Unknown"}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        <div className="studio-scroll -mx-1 hidden overflow-x-auto px-1 sm:block" role="region" aria-label={`${b.title} (scrolls sideways)`} tabIndex={0}>
          <table className="cpt-table w-full min-w-max border-collapse text-sm">
            <thead>
              <tr className="border-b border-border">
                {b.columns.map((c) => (
                  <th key={c.key} scope="col" className={`px-2 pb-2 text-[12.5px] font-medium text-muted-foreground ${c.align === "right" ? "text-right" : "text-left"}`}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {b.columns.map((c, j) => {
                    const v = r[c.key] ?? "";
                    const cls = `px-2 py-2 align-top ${c.align === "right" ? "cpt-num text-right" : "text-left"} ${j === 0 ? "max-w-[16rem] font-medium text-foreground" : "text-foreground"}`;
                    return j === 0 ? <th key={c.key} scope="row" className={cls}>{v || "Not set"}</th> : <td key={c.key} className={cls}>{v || "Unknown"}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      {b.note && <p className="text-[13px] leading-5 text-muted-foreground">{b.note}</p>}
    </section>
  );
}

const BADGE_ICON: Record<keyof typeof AD_BADGE_LABEL, LucideIcon> = { best: Star, watch: Eye, cut: Scissors, new: Sparkles, draft: PencilLine };

function AdBadge({ badge }: { badge: keyof typeof AD_BADGE_LABEL }) {
  const Icon = BADGE_ICON[badge];
  const cls = badge === "best" ? "cpt-badge cpt-badge--solid" : badge === "cut" ? "cpt-badge cpt-badge--plate !text-[var(--cpt-bad)]" : badge === "watch" ? "cpt-badge cpt-badge--plate !text-[var(--cpt-wait)]" : "cpt-badge cpt-badge--plate";
  return <span className={cls}><Icon className="size-3" aria-hidden />{AD_BADGE_LABEL[badge]}</span>;
}

function Thumb({ url, alt }: { url?: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  const src = url && /^https:\/\//i.test(url) && !broken ? url : null;
  return (
    <div className="cpt-thumb relative aspect-square w-full overflow-hidden">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <span className="flex h-full flex-col items-center justify-center gap-1.5 text-[13px]"><ImageOff className="size-5" aria-hidden />No preview</span>
      )}
    </div>
  );
}

export function AdsBlock({ b }: { b: Of<"ads"> }) {
  return (
    <section className="space-y-3" aria-label={b.title} data-block="ads">
      <div className="px-1"><BlockHeader title={b.title} range={b.range} source={b.source} /></div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3">
        {b.items.map((ad) => (
          <li key={ad.id} className="cpt-card flex flex-col overflow-hidden" data-badge={ad.badge}>
            <div className="relative">
              <Thumb url={ad.imageUrl} alt={ad.headline ? `Ad: ${ad.headline}` : `Ad: ${ad.name}`} />
              {ad.badge && <span className="absolute top-2 left-2"><AdBadge badge={ad.badge} /></span>}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
              <div className="min-w-0">
                <h4 className="line-clamp-2 text-sm font-semibold text-foreground">{ad.name}</h4>
                {(ad.campaign || ad.status) && (
                  <p className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                    {ad.campaign}{ad.campaign && ad.status ? ", " : ""}{ad.status && <span>{ad.campaign ? ad.status.toLowerCase() : ad.status}</span>}
                  </p>
                )}
              </div>
              {(ad.headline || ad.body) && (
                <p className="line-clamp-3 text-[13px] leading-5 text-foreground">
                  {ad.headline && <strong className="font-semibold">{ad.headline} </strong>}
                  {ad.body && <span className="text-muted-foreground">{ad.body}</span>}
                </p>
              )}
              {ad.metrics.length > 0 && (
                <dl className="mt-auto divide-y divide-border border-t border-border">
                  {ad.metrics.map((m) => (
                    <div key={m.label} className="flex items-start justify-between gap-3 py-1.5">
                      <dt className="min-w-0 text-[13px] leading-5 text-muted-foreground">{m.label}</dt>
                      <dd className="flex flex-col items-end gap-1">
                        <span className={`cpt-num text-sm font-semibold ${m.evidence === "unknown" ? "text-muted-foreground" : "text-foreground"}`}>{m.value}</span>
                        <EvidenceChip level={m.evidence} />
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </li>
        ))}
      </ul>
      {b.note && <p className="px-1 text-[13px] leading-5 text-muted-foreground">{b.note}</p>}
    </section>
  );
}

const PROGRESS: Record<Of<"objective">["progress"][number]["status"], { icon: LucideIcon; word: string; cls: string }> = {
  done: { icon: Check, word: "Done", cls: "text-[var(--studio-gold)]" },
  running: { icon: Loader2, word: "Now", cls: "cpt-spin text-[var(--studio-gold)]" },
  next: { icon: Circle, word: "Next", cls: "text-muted-foreground" },
  blocked: { icon: AlertTriangle, word: "Blocked", cls: "cpt-tone-bad" },
};

export function ObjectiveBlock({ b }: { b: Of<"objective"> }) {
  const facts = [
    b.target ? { label: "Target", value: b.target } : null,
    b.byDate ? { label: "By", value: formatDay(b.byDate) } : null,
    b.budget ? { label: "Budget", value: b.budget } : null,
  ].filter((x): x is { label: string; value: string } => x !== null);
  return (
    <section className="cpt-card space-y-3 p-3 sm:p-4" aria-label={`Goal: ${b.title}`} data-block="objective">
      <div className="flex items-start gap-2.5">
        <Target className="mt-1 size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />
        <div className="min-w-0">
          <p className="text-[13px] text-muted-foreground">Your goal</p>
          <h3 className="font-display text-lg leading-snug text-foreground">{b.title}</h3>
        </div>
      </div>
      {facts.length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {facts.map((f) => (
            <div key={f.label} className="flex gap-1.5"><dt className="text-muted-foreground">{f.label}</dt><dd className="cpt-num font-semibold text-foreground">{f.value}</dd></div>
          ))}
        </dl>
      )}
      {b.progress.length > 0 && (
        <ol className="space-y-1.5 border-t border-border pt-3">
          {b.progress.map((p, i) => {
            const s = PROGRESS[p.status];
            const Icon = s.icon;
            return (
              <li key={i} className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-2 text-sm leading-6">
                <span className="grid h-6 place-items-center"><Icon className={`size-4 ${s.cls}`} aria-hidden /></span>
                <span className="min-w-0">
                  <span className={p.status === "next" ? "text-muted-foreground" : "text-foreground"}>{p.label}</span>
                  {p.detail && <span className="block text-[13px] leading-5 text-muted-foreground">{p.detail}</span>}
                </span>
                <span className={`text-[12.5px] font-medium ${p.status === "blocked" ? "cpt-tone-bad" : p.status === "running" ? "cpt-tone-wait" : "text-muted-foreground"}`}>{s.word}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const WORK: Record<Of<"work">["status"], { icon: LucideIcon; word: string; cls: string; tone: string }> = {
  queued: { icon: Clock, word: "Queued", cls: "", tone: "cpt-tone-quiet" },
  working: { icon: Loader2, word: "Working", cls: "cpt-spin", tone: "cpt-tone-wait" },
  ready: { icon: Check, word: "Ready", cls: "", tone: "cpt-tone-good" },
  failed: { icon: AlertTriangle, word: "Failed", cls: "", tone: "cpt-tone-bad" },
};

export function WorkBlock({ b }: { b: Of<"work"> }) {
  const s = WORK[b.status];
  const Icon = s.icon;
  const Kind = b.target === "video" ? Film : Megaphone;
  const href = safeHref(b.href);
  const linkText = b.status === "ready" ? (b.target === "video" ? "Watch the video" : "See the ads") : b.target === "video" ? "Open the video chat" : "Open the ad pack";
  return (
    <section className="cpt-card flex flex-wrap items-center gap-x-3 gap-y-2 p-3" aria-label={`${b.target === "video" ? "Video" : "Ads"}: ${b.label}`} data-block="work" data-status={b.status}>
      <Kind className="size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />
      <p className="min-w-0 flex-1 basis-40 text-sm font-medium text-foreground">{b.label}</p>
      <span className={`cpt-badge ${s.tone}`} role="status"><Icon className={`size-3.5 ${s.cls}`} aria-hidden />{s.word}</span>
      {href && (
        <a href={href} className="cpt-link inline-flex min-h-11 items-center text-sm font-medium" {...(isExternal(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{linkText}</a>
      )}
    </section>
  );
}

const NOTICE_ICON = { info: Info, warning: AlertTriangle, blocked: Ban } as const;
const NOTICE_WORD = { info: "Note", warning: "Heads up", blocked: "Blocked" } as const;

export function NoticeBlock({ b }: { b: Of<"notice"> }) {
  const Icon = NOTICE_ICON[b.tone];
  const href = b.action ? safeHref(b.action.href) : null;
  return (
    <div className="cpt-notice flex flex-wrap items-start gap-x-3 gap-y-1 rounded-r-xl px-3 py-2.5 text-sm leading-6" data-tone={b.tone} data-block="notice" role={b.tone === "info" ? undefined : "note"}>
      <Icon className={`mt-1 size-4 shrink-0 ${b.tone === "warning" ? "cpt-tone-wait" : b.tone === "blocked" ? "cpt-tone-bad" : "text-muted-foreground"}`} aria-hidden />
      <p className="min-w-0 flex-1 basis-48"><span className="sr-only">{NOTICE_WORD[b.tone]}: </span>{b.text}</p>
      {b.action && href && (href === APP_PAGES.google_ads.href ? (
        <button type="button" onClick={openGoogleConnect} aria-haspopup="dialog" className="cpt-link inline-flex min-h-11 items-center font-medium sm:min-h-6">{b.action.label}</button>
      ) : (
        <a href={href} className="cpt-link inline-flex min-h-11 items-center font-medium sm:min-h-6" {...(isExternal(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{b.action.label}</a>
      ))}
    </div>
  );
}

export function CaptainBlockView({ b }: { b: CaptainBlock }) {
  switch (b.kind) {
    case "metrics": return <MetricsBlock b={b} />;
    case "table": return <TableBlock b={b} />;
    case "ads": return <AdsBlock b={b} />;
    case "proposal": return <ProposalCard b={b} />;
    case "objective": return <ObjectiveBlock b={b} />;
    case "work": return <WorkBlock b={b} />;
    case "notice": return <NoticeBlock b={b} />;
  }
}

export function CaptainBlocks({ blocks }: { blocks: CaptainBlock[] }) {
  if (blocks.length === 0) return null;
  return <div className="flex min-w-0 flex-col gap-3" data-testid="captain-blocks">{blocks.map((b) => <CaptainBlockView key={`${b.kind}:${b.id}`} b={b} />)}</div>;
}
