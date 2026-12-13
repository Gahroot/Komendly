import type { PlannedCue } from "./frame-qa";

// Describe the object's motion, not the name of the film. All times come from the composition.
// Literal timeline calls only: never run arbitrary animation JS in the worker.
export function physicalActions(
  html: string,
  cues: PlannedCue[],
): PlannedCue[] {
  const script = Array.from(
    html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),
    (m) => m[1],
  )
    .join("\n")
    .slice(0, 500000);
  const camera =
    /\bid=['"](?:camera|lens|optic|iris|shutter|instant-camera)['"]/i.test(
      html,
    ) ||
    cues.some((c) =>
      /\b(shutter|autofocus|exposure|lens)\b/i.test(`${c.sfx} ${c.name}`),
    );
  if (!camera) return cues;
  const times: PlannedCue[] = [];
  const feed = /\bid=['"](?:feed|roller|print|printer|paper)['"]/i.test(html);
  function add(id: string, t: number, d: number, props: string) {
    if (!(t >= 0 && d > 0 && d <= 4)) return;
    const s = id.toLowerCase();
    if (
      /^(focus|autofocus|optic|lens)$/.test(s) &&
      /rotation|scale|transform/.test(props)
    ) {
      times.push({ sfx: "focus", name: s, t: t + Math.max(0, (d - 0.55) / 2) });
    } else if (
      /^(flash|bloom|flashlight)$/.test(s) &&
      /(?:opacity|autoAlpha)\s*:\s*1\b/.test(props)
    ) {
      times.push({ sfx: "exposure", name: s, t: t + d });
    } else if (
      /^(print|paper|photopaper|card|feed|photo)$/.test(s) &&
      (feed || s === "print") &&
      /\b(?:y|x|yPercent|xPercent)\s*:/.test(props)
    ) {
      times.push({ sfx: "eject", name: s, t });
    }
  }
  for (const m of script.matchAll(
    /\b(?:move|at)\(\s*['"]#?([\w-]+)['"]\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*\{([^}]{1,400})\}/g,
  ))
    add(m[1]!, Number(m[2]), Number(m[3]), m[4]!);
  for (const m of script.matchAll(
    /\.to\(\s*['"]#([\w-]+)['"]\s*,\s*\{([^}]{1,400})\}\s*,\s*([\d.]+)\s*\)/g,
  ))
    add(
      m[1]!,
      Number(m[3]),
      Number(m[2]!.match(/duration\s*:\s*([\d.]+)/)?.[1]),
      m[2]!,
    );
  for (const m of script.matchAll(/\.set\(\s*['"]#(?:flash|bloom)['"]\s*,\s*\{\s*visibility\s*:\s*['"]visible['"]\s*\}\s*,\s*([\d.]+)\s*\)/g)) {
    if (Number.isFinite(Number(m[1]))) times.push({sfx:"exposure", name:"flash", t:Number(m[1])});
  }
  const mapped = cues.map((c) => {
    const label = `${c.sfx} ${c.name ?? ""}`.toLowerCase();
    // A named catch on a focus ring or the landing of the print is a contact, not a motor.
    if (/^(metal|lock|hold|quiet|silent|caption|logo|reveal|cards|tap|impact|snap)$/i.test(c.sfx)) return c;
    const sfx = /\b(focus|autofocus|lens)\b/.test(label)
      ? "focus"
      : /\b(shutter|exposure|flash burst)\b/.test(label)
        ? "exposure"
        : /\b(feed|eject|print|printer)\b/.test(label)
          ? "eject"
          : c.sfx;
    return { ...c, sfx };
  });
  // Prefer an explicit rotation to the decorative scale on the same lens, and the
  // first paper movement to later repositioning of the same photo.
  const result: PlannedCue[] = [];
  const priority = (c: PlannedCue) =>
    c.name === "focus" || c.name === "autofocus" ? 1 : 0;
  for (const c of [
    ...times.sort((a, b) => priority(b) - priority(a) || a.t - b.t),
    ...mapped,
  ]) {
    if (result.length >= 200) break;
    if (["focus", "exposure", "eject"].includes(c.sfx)) {
      if (
        mapped.some(
          (q) =>
            /^(quiet|silent|hold)$/.test(q.sfx) && Math.abs(c.t - q.t) < 0.12,
        )
      )
        continue;
      if (
        result.some(
          (q) =>
            q.sfx === c.sfx &&
            Math.abs(q.t - c.t) < (c.sfx === "exposure" ? 0.2 : 0.85),
        )
      )
        continue;
    }
    // Once a sheet is out, later transforms of that sheet are only layout changes.
    // A new exposure starts a new cycle; distinct explicit feeds can also stand alone.
    if (c.sfx === 'eject' && result.some(q => q.sfx === 'eject' && q.t < c.t &&
        (c.t - q.t < 2 || (times.includes(c) && c.name === q.name)) &&
        ![...times, ...mapped].some(e => e.sfx === 'exposure' && e.t > q.t && e.t < c.t))) continue;
    // Moving the ejected photo to the end card is not another motor stroke or page turn.
    if (c.sfx==='transition' && /^(card|feed|photo|paper)$/i.test(c.name??'') &&
        times.some(e=>e.sfx==='eject' && c.t>=e.t && c.t-e.t<3))continue;
    result.push(c);
  }
  return result.sort((a, b) => a.t - b.t);
}
