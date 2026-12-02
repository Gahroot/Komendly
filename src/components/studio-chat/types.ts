import type { RenderView, StudioAccountView, ThreadEvent, ThreadMessage, UploadView } from "@/lib/studio/thread";

export interface SessionSummary {
  id: string;
  title: string;
  status: string;
  freeVideo: boolean;
  lastActivityAt: string;
  archived: boolean;
  /** Ozzy's weekly "Monday video": never needs credits. */
  autopilot?: boolean;
}

export interface ThreadData {
  session: SessionSummary;
  messages: ThreadMessage[];
  renders: RenderView[];
  uploads: UploadView[];
  events: ThreadEvent[];
  lastEventId: string;
  /** When the newest progress event was written (stall check after a reload). */
  lastEventAt?: string | null;
  account: StudioAccountView;
}

export interface Paywall {
  code: string;
  neededCredits: number;
}
