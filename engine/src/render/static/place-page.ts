// Places every img[data-place] after text fit, from its real box: focal/face-aware cover, or the whole photo framed
// (<= MAX_UPSCALE x native) on a blurred copy of itself when a cover crop would zoom, cut a face or go soft.
import type { Page } from "playwright";
import { fitImage, parsePlaceAttr, type Fitted } from "./imagery";

export interface Placement { mode: Fitted["mode"]; scale: number; box: { width: number; height: number }; natural: { width: number; height: number } }

interface Probe { i: number; place: string; nw: number; nh: number; w: number; h: number }
type Apply = { i: number; mode: "cover"; position: string } | { i: number; mode: "framed"; width: number; height: number; anchor: "center" | "top"; backdrop: boolean };

export async function placeImages(page: Page): Promise<Placement[]> {
  const probes = (await page.evaluate(() => {
    const out: Array<{ i: number; place: string; nw: number; nh: number; w: number; h: number }> = [];
    document.querySelectorAll<HTMLImageElement>("img[data-place]").forEach((el, i) => {
      el.setAttribute("data-place-i", String(i));
      out.push({ i, place: el.dataset.place ?? "", nw: el.naturalWidth, nh: el.naturalHeight, w: el.clientWidth, h: el.clientHeight });
    });
    return out;
  })) as Probe[];
  const applies: Apply[] = [];
  const report: Placement[] = [];
  for (const p of probes) {
    const hint = parsePlaceAttr(p.place);
    if (!hint || p.nw < 1 || p.nh < 1 || p.w < 2 || p.h < 2) continue;
    const f = fitImage({ width: p.nw, height: p.nh }, hint, p.w, p.h);
    report.push({ mode: f.mode, scale: Math.round(f.scale * 1000) / 1000, box: { width: p.w, height: p.h }, natural: { width: p.nw, height: p.nh } });
    applies.push(f.mode === "cover" ? { i: p.i, mode: "cover", position: f.position } : { i: p.i, mode: "framed", width: f.width, height: f.height, anchor: f.anchor, backdrop: !hint.page });
  }
  if (applies.length) {
    await page.evaluate((list: Apply[]) => {
      for (const a of list) {
        const el = document.querySelector<HTMLImageElement>(`img[data-place-i="${a.i}"]`);
        if (!el) continue;
        if (a.mode === "cover") {
          el.style.objectFit = "cover";
          el.style.objectPosition = a.position;
          continue;
        }
        const left = el.offsetLeft, top = el.offsetTop, w = el.clientWidth, h = el.clientHeight;
        if (a.backdrop) {
          // Blurred, dimmed copy of the same photo fills the box (no letterbox bars, no stretched pixels).
          const wrap = document.createElement("div");
          wrap.className = "place-bg";
          wrap.setAttribute("style", `position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;overflow:hidden;pointer-events:none`);
          const bg = document.createElement("img");
          bg.src = el.src;
          bg.alt = "";
          bg.setAttribute("style", "position:absolute;left:-10%;top:-10%;width:120%;height:120%;max-width:none;object-fit:cover;filter:blur(36px) brightness(.74) saturate(1.1)");
          wrap.appendChild(bg);
          el.parentElement?.insertBefore(wrap, el);
        }
        const x = left + Math.round((w - a.width) / 2);
        const y = top + (a.anchor === "top" ? 0 : Math.round((h - a.height) / 2));
        el.style.cssText += `;position:absolute;inset:auto;left:${x}px;top:${y}px;width:${a.width}px;height:${a.height}px;max-width:none;max-height:none;object-fit:contain;object-position:50% 0%`;
        if (a.width < w - 2 && a.height < h - 2) el.style.cssText += ";border-radius:14px;box-shadow:0 24px 60px -24px rgba(0,0,0,.6)";
      }
    }, applies);
    // Backdrops are data URIs already decoded by the page: wait for them so the screenshot never misses one.
    await page.evaluate(() => Promise.all([...document.querySelectorAll<HTMLImageElement>(".place-bg img")].map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; })))));
  }
  return report;
}
