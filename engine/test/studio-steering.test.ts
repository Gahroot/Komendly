// Founder, 23 Dec: "I can just send a message without having to hit the stop button"; previews of the wrong company; and after a Stop
// Ozzy asked for the video he was making himself.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { queuedAttachments, queuedRouteOf, steeredAttachments, steerForOf } from "../../src/lib/studio/contracts";
import { isWorkStill, showsSomething } from "../src/studio/previews";
import { markSteered, startQueued, steerText } from "../src/studio/queued";
import { ownWords, requestSoFar } from "../src/studio/request";

const T = (min: number) => new Date(Date.UTC(2026, 11, 23, 12, min));

describe("previews show the video being made", () => {
  it("only stills the agent took of its own work", () => {
    for (const p of ["snapshots/at-2.0.png", "scene/snapshots/frame-01.png", "contact-sheet.jpg", "qa/beat-3.png"]) expect(isWorkStill(p), p).toBe(true);
    for (const p of ["content/ad-1.jpg", "content/frame-1.jpg", "references/shot-1.png", "uploads/still.png", "brand/logo.png", "assets/frame.png", "logo.png", "hero.jpg", "snapshots/a.mp4"]) expect(isWorkStill(p), p).toBe(false);
  });
  it("skips blank frames, scraps and broken files; keeps a real frame", async () => {
    const flat = await sharp({ create: { width: 540, height: 960, channels: 3, background: "#121212" } }).png().toBuffer();
    const real = await sharp(flat).composite([{ input: Buffer.from('<svg width="540" height="960"><rect x="60" y="300" width="420" height="300" fill="#c6ff3d"/></svg>') }]).png().toBuffer();
    expect(await showsSomething(flat)).toBe(false);
    expect(await showsSomething(real)).toBe(true);
    expect(await showsSomething(await sharp(real).resize(180, 320).png().toBuffer())).toBe(false);
    expect(await showsSomething(Buffer.from("nope"))).toBe(false);
  });
});

describe("the request Ozzy works from", () => {
  const brief = { id: "u1", content: "Create a video ad for bringit.cool, not a replacement for Komendly.com", attachments: [{ captainBriefFor: "a0" }], createdAt: T(1) };
  const ask = { id: "u0", content: "make a video ad for https://bringit.cool", attachments: [], createdAt: T(0) };
  const change = { id: "u2", content: "this is too broad", attachments: [], createdAt: T(9) };
  it("after a Stop with no video yet: the whole request, and never 'attach the video'", () => {
    const t = requestSoFar({ said: [ask, brief, change], newestId: "u2", replyId: "a2", hasVideo: false, replies: [{ id: "a1", status: "cancelled", createdAt: T(1) }] });
    expect(t).toContain("https://bringit.cool");
    expect(t).toContain("this is too broad");
    expect(t).toContain("never ask the user to attach");
    expect(t).toContain("stopped before it was done");
  });
  it("a first message stays exactly what they typed", () => {
    expect(requestSoFar({ said: [ask], newestId: "u0", replyId: "a1", hasVideo: false, replies: [] })).toBe(ask.content);
  });
  it("with a video: messages that waited together and a failed try count, settled ones don't", () => {
    const m = (id: string, min: number, attachments: unknown[] = []) => ({ id, content: id, attachments, createdAt: T(min) });
    const said = [m("old", 1), m("added-then", 3, [{ steerFor: "a1" }]), m("one", 10), m("two", 11)];
    expect(requestSoFar({ said, newestId: "two", replyId: "a3", hasVideo: true, replies: [{ id: "a1", status: "done", createdAt: T(2) }] })).toBe("one\n\ntwo");
    expect(requestSoFar({ said: [m("one", 10), m("added", 12, [{ steerFor: "a2" }])], newestId: "one", replyId: "a2", hasVideo: true, replies: [{ id: "a1", status: "done", createdAt: T(2) }] })).toBe("one\n\nadded");
    expect(requestSoFar({ said: [m("one", 10), m("two", 14)], newestId: "two", replyId: "a3", hasVideo: true, replies: [{ id: "a2", status: "error", createdAt: T(10) }, { id: "a1", status: "done", createdAt: T(2) }] })).toBe("one\n\ntwo");
  });
  it("other businesses count only when the owner named them, not Ozzy's own brief", () => {
    expect(ownWords([ask, brief])).not.toContain("Komendly");
    expect(ownWords([brief])).toContain("Komendly");
  });
});

describe("waiting messages", () => {
  it("keep their files; the waiting mark goes once read", () => {
    const a = queuedAttachments(["f1"], { route: "captain", userId: "u" });
    expect(queuedRouteOf(a)).toEqual({ route: "captain", userId: "u" });
    expect(steeredAttachments(a, "a1")).toEqual([{ uploadId: "f1" }, { steerFor: "a1" }]);
    expect(steerForOf(steeredAttachments(a, null))).toBeNull();
    expect(queuedRouteOf([{ uploadId: "x" }])).toBeNull();
  });
  it("tells the agent it is about this video", () => {
    expect(steerText(" shorter ", ["a.png"])).toMatch(/^shorter\n\nAttached with this message: \.\/uploads\/a\.png\./);
  });

  type Row = Record<string, unknown> & { id: string; status: string; attachments: unknown; createdAt: Date };
  const fakeDb = (o: { session?: string; route: "studio" | "captain"; balance?: number; n?: number; suspendedAt?: Date | null; plan?: string | null; subStatus?: string | null; unlimitedUntil?: Date | null; autopilotWeek?: string | null; activeSessions?: number; lastAssistantAt?: Date | null; isAdmin?: boolean }) => {
    const msgs: Row[] = Array.from({ length: o.n ?? 2 }, (_, i) => ({ id: `q${i}`, role: "user", content: `c${i}`, status: "queued", attachments: queuedAttachments([], { route: o.route, userId: "owner" }), createdAt: T(i) }));
    const jobs: Array<Record<string, unknown>> = [];
    const session = { id: "s", workspaceId: "w", archivedAt: null, autopilotWeek: o.autopilotWeek ?? null, freeVideo: false, status: o.session ?? "idle" };
    const db = {
      studioMessage: {
        findMany: async () => msgs.filter((m) => m.role === "user" && m.status === "queued"),
        findFirst: async () => (o.lastAssistantAt ? { createdAt: o.lastAssistantAt } : null),
        updateMany: async ({ where, data }: { where: { id: string; status: string }; data: object }) => { const m = msgs.find((x) => x.id === where.id && x.status === where.status); if (m) Object.assign(m, data); return { count: m ? 1 : 0 }; },
        create: async ({ data }: { data: object }) => { const m = { id: `r${msgs.length}`, ...data } as Row; msgs.push(m); return m; },
        update: async ({ where, data }: { where: { id: string }; data: object }) => Object.assign(msgs.find((x) => x.id === where.id)!, data),
      },
      studioSession: {
        findUnique: async () => session,
        count: async () => o.activeSessions ?? 0,
        updateMany: async ({ data }: { data: { status: string } }) => { if (["queued", "working"].includes(session.status)) return { count: 0 }; session.status = data.status; return { count: 1 }; },
      },
      adsWorkspace: { findUniqueOrThrow: async () => ({ id: "w", ownerId: "owner", parentWorkspaceId: null, creditBalance: o.balance ?? 100, studioFreeVideos: 0, adsPlan: o.plan ?? null, subscriptionStatus: o.subStatus ?? null, unlimitedUntil: o.unlimitedUntil ?? null, suspendedAt: o.suspendedAt ?? null }) },
      user: { findUnique: async () => ({ isAdmin: Boolean(o.isAdmin) }) },
      studioRender: { findMany: async () => [] },
      studioEvent: { create: async () => ({}) },
      adJob: { create: async ({ data }: { data: Record<string, unknown> }) => { jobs.push(data); return { id: `j${jobs.length}` }; } },
      $transaction: async (f: (tx: unknown) => unknown) => f(db),
    };
    return { db: db as never, msgs, jobs, session };
  };
  it("a video chat answers everything waiting in one turn", async () => {
    const f = fakeDb({ route: "studio" });
    expect(await startQueued(f.db, "s")).toEqual({ started: "studio" });
    expect(f.jobs).toHaveLength(1);
    expect(f.jobs[0]).toMatchObject({ type: "studio_turn", payload: { userMessageId: "q1" } });
    expect(f.msgs.filter((m) => m.role === "user").every((m) => m.status === "done")).toBe(true);
    expect(f.session.status).toBe("queued");
  });
  it("Captain answers them one at a time, as the owner who wrote them", async () => {
    const f = fakeDb({ route: "captain" });
    expect(await startQueued(f.db, "s")).toEqual({ started: "captain" });
    expect(f.jobs[0]).toMatchObject({ type: "ozzy_captain_turn", payload: { userMessageId: "q0", userId: "owner" } });
    expect(f.msgs.find((m) => m.id === "q1")!.status).toBe("queued");
  });
  it("starts nothing while a turn runs, or when nothing waits", async () => {
    const f = fakeDb({ route: "studio", session: "working" });
    expect(await startQueued(f.db, "s")).toBeNull();
    expect(f.jobs).toHaveLength(0);
    expect(await startQueued(fakeDb({ route: "studio", n: 0 }).db, "s")).toBeNull();
  });
  it("blocks suspended workspaces, honors unlimited concurrency, flags autopilot, and prevents clock-skew ordering", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    expect(await startQueued(fakeDb({ route: "studio", suspendedAt: T(0) }).db, "s")).toBeNull();
    expect(await startQueued(fakeDb({ route: "studio", unlimitedUntil: tomorrow, activeSessions: 1 }).db, "s")).toBeNull();
    expect(await startQueued(fakeDb({ route: "studio", unlimitedUntil: tomorrow, activeSessions: 1, isAdmin: true }).db, "s")).toEqual({ started: "studio" });
    const auto = fakeDb({ route: "studio", autopilotWeek: "2026-W52" });
    expect(await startQueued(auto.db, "s")).toEqual({ started: "studio" });
    expect(auto.jobs[0]).toMatchObject({ payload: { autopilot: true } });
    const future = new Date(Date.now() + 60_000);
    const skewed = fakeDb({ route: "studio", lastAssistantAt: future, n: 1 });
    await startQueued(skewed.db, "s");
    expect(skewed.msgs[0]!.createdAt.getTime()).toBeGreaterThan(future.getTime());
  });
  it("no credits: says so, starts and charges nothing", async () => {
    const f = fakeDb({ route: "studio", balance: 0 });
    expect(await startQueued(f.db, "s")).toEqual({ started: "blocked" });
    expect(f.jobs).toHaveLength(0);
    expect(f.session.status).toBe("idle");
    expect(String(f.msgs.at(-1)!.content)).toContain("Nothing was started or charged");
  });
  it("a message taken back by Stop is never marked as read", async () => {
    const f = fakeDb({ route: "studio", n: 1 });
    f.msgs[0]!.status = "done";
    expect(await markSteered(f.db, { id: "q0", content: "", attachments: [], createdAt: T(0) }, "a")).toBe(false);
  });
});

describe("the agent process", () => {
  it("hears a message while it works, confirms it, and still exits by itself", async () => {
    const dir = await mkdtemp(join(tmpdir(), "steer-"));
    const cli = join(dir, "cli");
    await mkdir(join(cli, "motion-agent"), { recursive: true });
    await mkdir(join(cli, "tools"), { recursive: true });
    await writeFile(join(cli, "package.json"), '{"type":"module"}');
    await writeFile(join(cli, "tools", "ask-user.js"), "export const createAskUserTool = () => ({});");
    // Stands in for the real agent: works until it is told something, then says it back.
    await writeFile(join(cli, "motion-agent", "motion-agent.js"), `
      const on = {}; let q = [];
      export const createMotionAgentSession = async () => ({
        eventBus: { on: (n, f) => { on[n] = f; } }, initialize: async () => {}, dispose: async () => {}, getState: () => ({}),
        queueMessage: (t) => q.push(t), drainQueue: () => q.splice(0).join("\\n\\n"),
        prompt: async () => { on.text_delta({ text: "working" }); while (!q.length) await new Promise((r) => setTimeout(r, 20)); on.text_delta({ text: "heard: " + q.splice(0).join("|") }); },
      });`);
    await writeFile(join(dir, "prompt.txt"), "make a video");
    const runner = join(__dirname, "../src/modules/ezmotion/agent/run-studio-agent.mjs");
    const lines: Array<Record<string, unknown>> = [];
    const child = spawn(process.execPath, [runner, dir, join(dir, "prompt.txt")], { env: { ...process.env, STUDIO_AGENT_CLI_DIST: cli, STUDIO_QA: "0" }, stdio: ["pipe", "pipe", "pipe"] });
    let buf = "";
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.stdout.on("data", (d) => {
      buf += d;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const l = JSON.parse(buf.slice(0, i)) as Record<string, unknown>;
        buf = buf.slice(i + 1);
        lines.push(l);
        if (l.text === "working") child.stdin.write(`not json\n${JSON.stringify({ type: "steer", id: "m1", text: "make it shorter" })}\n`);
      }
    });
    const code = await new Promise((r) => child.on("close", r));
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(lines).toContainEqual({ type: "steered", id: "m1" });
    expect(lines).toContainEqual({ type: "text_delta", text: "heard: make it shorter" });
    expect(lines.at(-1)).toMatchObject({ type: "done", ok: true });
  }, 20_000);
});
