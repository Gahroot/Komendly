// Plain-words failure text for a Studio turn (shown once in the chat). Pure.
// "Nothing was charged" is only written where the code makes it true: a render is charged in ONE transaction with
// its StudioRender row (charge.ts chargeAndRecord, after the video is finished), so any turn that failed, timed out,
// was interrupted or never started has no render row and no charge. Callers check for a render row before using these.

/** Friendly words for a failure; never leaks internals. One sentence of cause, then whether it was charged. */
export function friendlyError(code: string): string {
  switch (code) {
    case "cancelled": return "Stopped. Tell me what you'd like instead.";
    case "timeout": return "This one took longer than I'm allowed to spend on a single video, so I stopped. Nothing was charged.";
    case "no_login": return "My video tools were offline for a moment, so I couldn't make it. Nothing was charged.";
    case "render": return "The last step, putting your video together, didn't work this time. Nothing was charged.";
    case "delivery": return "I built your video but couldn't save the finished file. Nothing was charged.";
    case "interrupted": return "My video maker was interrupted while it worked on this, so it didn't finish. Nothing was charged.";
    case "stale": return "This waited too long in line, so I didn't start it. Nothing was charged.";
    case "overdue": return "This one ran far longer than it should have, so I stopped it. Nothing was charged.";
    default: return "Something broke on my side while making your video, so it didn't finish. Nothing was charged.";
  }
}

/** Pure: the text saved on a failed turn: just the one sentence (the chat shows it once; half-finished progress notes mislead). */
export function errorReply(code: string, _streamed?: string): string {
  return friendlyError(code);
}
