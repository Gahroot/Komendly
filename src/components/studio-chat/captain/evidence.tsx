"use client";
import { CircleHelp, Calculator, Gauge, Link2, MessageSquareQuote, Megaphone, type LucideIcon } from "lucide-react";
import type { EvidenceLevel } from "@/lib/captain/contracts";
import { EVIDENCE_HELP, EVIDENCE_LABEL, SOFT_EVIDENCE } from "./format";

const ICON: Record<EvidenceLevel, LucideIcon> = {
  measured: Gauge,
  reported: Megaphone,
  owner_reported: MessageSquareQuote,
  linked_payment: Link2,
  estimate: Calculator,
  unknown: CircleHelp,
};

/** How a number is known: always the words, with a dashed outline for estimates and unknowns. */
export function EvidenceChip({ level }: { level: EvidenceLevel }) {
  const Icon = ICON[level];
  return (
    <span className="cpt-chip" data-level={level} data-soft={SOFT_EVIDENCE.has(level) ? "" : undefined} title={EVIDENCE_HELP[level]}>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span><span className="sr-only">Evidence: </span>{EVIDENCE_LABEL[level]}</span>
    </span>
  );
}
