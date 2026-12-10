// Local-only UI fixture: node src/lib/studio/__tests__/reference-browser.fixture.mjs
// Mounts the real research dialog and Studio composer; serves deterministic fixture media and JSON, no DB/provider.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const [bundle, globals, studio, chat, jpeg] = await Promise.all([
  build({ bundle: true, write: false, jsx: "automatic", stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import { useRef, useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { ReferenceResearch, DraftCitations } from '@/components/studio-chat/reference-research';
    import { Composer } from '@/components/studio-chat/composer';
    function Fixture() {
      const [text, setText] = useState('');
      const [draft, setDraft] = useState(null);
      const ref = useRef(null);
      return <main className="studio min-h-dvh p-5"><section className="mx-auto max-w-3xl space-y-2">
        <h1 className="font-display text-2xl">Ozzy Studio — Reference fixture</h1>
        <ReferenceResearch sessionId="fixture" initialBrief={text} canDraft onDraft={(next) => { setText(next.text); setDraft(next); }} />
        {draft && <DraftCitations draft={draft} onClear={() => setDraft(null)} />}
        <Composer value={text} onChange={setText} textareaRef={ref} onSubmit={() => { void fetch('/api/studio/sessions/fixture/messages', {method:'POST'}); }} streaming={false} chips={[]} uploading={false} onFiles={() => {}} onRemoveChip={() => {}} />
      </section></main>;
    }
    createRoot(document.getElementById('root')).render(<Fixture />);
  ` } }),
  readFile("src/app/globals.css", "utf8").then((css) => postcss([tailwind()]).process(css, { from: "src/app/globals.css" })).then((r) => r.css),
  readFile("src/components/studio/studio.css", "utf8"),
  readFile("src/components/studio-chat/studio-chat.css", "utf8"),
  readFile("public/pins/landscapers.jpg"),
]);

const citation = { url: "https://example.test/source", credit: "Fixture editorial", observedAt: "2026-12-08", publicationDate: "2026-12-01" };
const moment = { id: "pause", category: "sound_design", technique: "A quiet beat before a music cue", startMs: 610, endMs: 1910, observation: "The music drops under the latch sound and returns on the reveal.", evidence: "publisher_observation", layers: [{ layer: "foley", role: "Latch hit" }, { layer: "music", role: "Warmer reveal cue" }] };
const found = { id: "garden", title: "Garden reveal", niche: "Landscaping", contentClass: "paid_ad", format: "reel", citation, durationMs: 9000, width: 720, height: 1280, availability: "inspectable", performance: { state: "unknown" }, match: moment, audio: { playback: "permissioned_excerpt" } };
const comparable = { ...found, id: "ceramics", niche: "Ceramics", title: "Ceramic reveal", audio: { playback: "unavailable" } };
const refs = [found, comparable];
const base = "/api/studio/sessions/fixture/references";
const frames = [{ path: `${base}/media/frame/garden/750`, timestampMs: 750 }];
const tickets = new Map();
let messages = 0;

createServer(async (req, res) => {
  const send = (type, body) => { res.setHeader("Content-Type", type); res.setHeader("Cache-Control", "no-store"); res.end(body); };
  const json = (value) => send("application/json", JSON.stringify(value));
  if (req.url === "/") return send("text/html", '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ozzy research fixture</title><link rel="stylesheet" href="/styles.css"><div id="root"></div><script src="/fixture.js"></script></html>');
  if (req.url === "/styles.css") return send("text/css", globals + studio + chat);
  if (req.url === "/fixture.js") return send("text/javascript", bundle.outputFiles[0].contents);
  if (req.url === "/counts") return json({ messages });
  if (req.url === "/api/studio/sessions/fixture/messages") { messages++; return json({}); }
  if (req.url?.startsWith(`${base}/media/`) && !req.url.endsWith("/audio")) return send("image/jpeg", jpeg);
  if (req.url !== base || req.method !== "POST") { res.statusCode = 404; return res.end(); }
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const { action, input } = JSON.parse(Buffer.concat(body).toString());
  switch (action) {
    case "search": return json({ action, items: [found], nextOffset: null, limitedSearchWindow: false });
    case "open": return json({ action, reference: { ...refs.find((r) => r.id === input.id), frames, moments: [moment] } });
    case "similar": return json({ action, from: { ...moment, source: citation }, items: [comparable], acrossNiches: true, coverage: "thin" });
    case "blueprint": return json({ action, sections: [{ key: input.section, title: "Sound design and mix", state: "observed", moments: [{ ...moment, frames }] }] });
    case "inspect": {
      if (input.kind === "audio") return json({ action, status: "unavailable", reason: "no_approved_audio" });
      tickets.set("frames-ticket", { ...input, endMs: input.endMs ?? input.startMs, reads: 0 });
      return json({ action, status: "queued", ticket: "frames-ticket" });
    }
    case "inspection": {
      const { reads, startMs, endMs, stepMs, kind } = tickets.get(input.id);
      tickets.get(input.id).reads++;
      return json({ action, status: reads ? "ready" : "queued", kind, requested: { startMs, endMs, stepMs }, frames: reads ? [{ timestampMs: startMs + 21, path: `${base}/media/inspection/frames-ticket/${startMs + 21}` }] : [], audioPath: null });
    }
    case "plan": return json({ action, plan: {
      title: "Proposed window-cleaning ad", targetMs: input.targetMs, assumptionList: ["No testimonials supplied"],
      beatMap: [{ startMs: 0, endMs: input.targetMs, shot: "Open on the squeegee", edit: "Cut on the lift", caption: "A clearer view", script: "Book a quote" }],
      audioCueSheet: [{ startMs: 500, endMs: 1000, layer: "foley", sync: "Squeegee lift", effect: "Attention", asset: "Record your own", mix: "Below dialogue", inspiration: 1 }],
      assetList: ["Fresh before and after footage"], editRecipe: "Record your own Foley and match the reveal.", checklist: ["Check speech clarity"],
      inspirations: input.selections.map((s, i) => ({ selection: i + 1, ...s, ...moment, sourceUrl: citation.url, credit: citation.credit })),
    } });
    case "draft": return json({ action, text: `${input.brief}\n\nTarget runtime: ${(input.targetMs / 1000).toFixed(3)}s.`, references: input.selections.map((s) => ({ ...s, ...moment, citation })) });
    default: res.statusCode = 400; return json({ error: "Unexpected fixture action" });
  }
}).listen(Number(process.env.STUDIO_REFERENCE_FIXTURE_PORT || 3819), "127.0.0.1", () => console.log("Studio reference fixture ready"));
