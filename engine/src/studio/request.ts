// What a Studio turn is asked for, in full. The agent used to get only the newest message: after a Stop, "this is too broad" arrived with
// no video in the chat and nothing else, and Ozzy asked the owner to attach the video he had been making himself (23 Dec).

import { steerForOf } from "../../../src/lib/studio/contracts";

export interface Said { id: string; content: string; attachments: unknown; createdAt: Date }

const has = (attachments: unknown, key: string): boolean => Array.isArray(attachments) && attachments.some((a) => !!a && typeof a === "object" && key in a);

/** The owner's own words: a brief Ozzy wrote for the studio is left out, unless that is all there is. */
export function ownWords(said: readonly Said[]): string {
  const own = said.filter((m) => !has(m.attachments, "captainBriefFor"));
  return (own.length ? own : said).map((m) => m.content).join("\n");
}

/**
 * The prompt's request. With a video in the chat: what they asked for since the last reply that settled (messages that waited together,
 * or a try that failed). With no video yet: everything asked so far, oldest first, and a plain line that the video is Ozzy's own
 * unfinished work. What they added while an earlier try of this reply ran always counts as part of the newest message.
 */
export function requestSoFar(o: { said: readonly Said[]; newestId: string; replyId: string; hasVideo: boolean; replies: ReadonlyArray<{ id: string; status: string; createdAt: Date }> }): string {
  const text = (m: Said) => m.content.trim();
  const added = o.said.filter((m) => m.id !== o.newestId && steerForOf(m.attachments) === o.replyId);
  const newest = o.said.filter((m) => m.id === o.newestId || added.includes(m)).map(text).join("\n\n");
  const others = o.said.filter((m) => m.id !== o.newestId && !added.includes(m));
  if (o.hasVideo) {
    const settled = o.replies.find((r) => r.status !== "error");
    const open = settled ? others.filter((m) => m.createdAt > settled.createdAt && steerForOf(m.attachments) !== settled.id) : [];
    return [...open.map(text), newest].join("\n\n");
  }
  if (!others.length) return newest;
  const last = o.replies[0]?.status;
  const stopped = last === "cancelled" || last === "error";
  return [
    `What the user asked for so far, oldest first:\n${others.map((m, i) => `${i + 1}. ${text(m)}`).join("\n")}`,
    `Their newest message (it wins where they differ):\n${newest}`,
    `[Studio note: no video has been delivered in this chat yet. You are the one making it, so "the video" means your own unfinished work: never ask the user to attach or describe it.${stopped ? " Your last attempt was stopped before it was done." : ""} Anything already built is in this folder (look for the newest index.html): keep what still fits, redo what doesn't, and deliver the finished video this turn.]`,
  ].join("\n\n");
}
