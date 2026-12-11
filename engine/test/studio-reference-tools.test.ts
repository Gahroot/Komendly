import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { bindStudioReferenceTools, studioReferenceMode, studioReferencePublisherIds } from "../src/studio/reference-tools";
// @ts-expect-error plain .mjs with the Motion SDK's actual tool object contract
import { createSessionWithReferenceTools } from "../src/modules/ezmotion/agent/studio-reference-tools.mjs";

const jpeg = Buffer.from([255, 216, 8, 9]);
const ref = { id: "r-1", revision: "v1", title: "Latch reveal", sourceUrl: "https://example.test/original", contentClass: "paid_ad", niche: "local service", durationMs: 4000, audioState: "track_present", publisher: { credit: "Maker", allowSound: true, allowAudio: true, allowPlanning: true }, moments: [
  { id: "m-1", startMs: 500, endMs: 1100, category: "picture", technique: "Cut", observation: "Reveal on the cut", evidence: "measured", measurement: { kind: "picture_change", onset: "abrupt", beforeMs: 567, afterMs: 610, changedAreaPct: 93, precision: "adjacent_decoded" } },
  { id: "m-2", startMs: 500, endMs: 1100, category: "sound_design", technique: "Latch", observation: "Latch leads the reveal", evidence: "publisher_observation", layers: [{ layer: "foley", role: "Latch" }] },
] };
const setup = (mode: "baseline" | "timeline" = "timeline") => {
  const db = { studioSession: { findFirst: vi.fn().mockResolvedValue({id:"s-1"}) }, adsWorkspaceMember: { findUnique: vi.fn().mockResolvedValue({ workspace: { adsPlan:"paid", subscriptionStatus:"active", currentPeriodEnd:null, suspendedAt:null } }) },
    libraryReference: { findFirst: vi.fn().mockResolvedValue(ref), findMany: vi.fn().mockResolvedValue([ref]) }, referenceFrame: { findMany: vi.fn().mockResolvedValue([{timestampMs:610, jpeg}]) } };
  const trace = vi.fn();
  const handle = bindStudioReferenceTools({ db: db as unknown as Parameters<typeof bindStudioReferenceTools>[0]["db"], sessionId:"s-1", workspaceId:"w-1", userId:"u-1", mode, approvedPublisherIds:["approved-fixture"], signal: new AbortController().signal, trace });
  return {db, trace, handle};
};
const request = (name: string, input: unknown) => ({kind:"studio_reference_request", id:1, name:`ozzy_reference_${name}`, input});
const fetchResult = async (mode: "baseline" | "timeline") => {
  const {handle} = setup(mode);
  const res = await handle(request("inspect", {id:"r-1", momentId:"m-1"}));
  return {data: JSON.parse(res!.text), images: res!.images};
};

describe("Ozzy native reference tools", () => {
  it("returns the same frames for both arms, but separate timeline and baseline representations", async () => {
    const baseline = await fetchResult("baseline");
    const candidate = await fetchResult("timeline");
    expect(candidate.images).toEqual(baseline.images);
    expect(candidate.images).toEqual([{timestampMs:610,data:jpeg.toString("base64")}]);
    expect(baseline.data.moments).toHaveLength(2);
    expect(baseline.data.timeline).toBeUndefined();
    expect(candidate.data.timeline.rows).toContainEqual(expect.objectContaining({lane:"picture",pointMs:610,timing:"measured_frame_bracket"}));
    expect(candidate.data.audio).toMatchObject({playback:"unavailable_to_studio_model"});
  });
  it("binds reads to the job's workspace, rejects a caller-supplied scope and rejects lost access", async () => {
    const {db, handle, trace} = setup();
    expect(await handle({...request("search", {query:"cut"}), workspaceId:"other"})).toBeNull();
    expect(JSON.parse((await handle(request("search", {query:"cut"})))!.text).items[0]).toMatchObject({id:"r-1",momentId:"m-1"});
    expect(db.adsWorkspaceMember.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({where:{workspaceId_userId:{workspaceId:"w-1",userId:"u-1"}}}));
    db.adsWorkspaceMember.findUnique.mockResolvedValue(null);
    expect(JSON.parse((await handle(request("inspect", {id:"r-1"})))!.text).state).toBe("unavailable_for_workspace");
    expect(db.referenceFrame.findMany).not.toHaveBeenCalled();
    expect(trace).toHaveBeenLastCalledWith(expect.objectContaining({state:"unavailable_for_workspace",audioPrepared:false}));
    expect(db.libraryReference.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({publisherId:{in:["approved-fixture"]}})}));
    expect(studioReferencePublisherIds(" ok-record , not bad/ , ok-record")).toEqual(["ok-record"]);
    expect(studioReferenceMode("timeline", undefined, "w-1")).toBe("off");
    expect(studioReferenceMode("timeline", "w-10", "w-1")).toBe("off");
    expect(studioReferenceMode("timeline", "w-2, w-1", "w-1")).toBe("timeline");
  });
  it("withholds revoked sound observations and does not leak media on a mid-call withdrawal", async () => {
    const {db, handle} = setup();
    db.libraryReference.findFirst.mockResolvedValueOnce({...ref,publisher:{ ...ref.publisher, allowSound:false }});
    expect(JSON.parse((await handle(request("inspect", {id:"r-1"})))!.text).momentIds).toEqual(["m-1"]);
    db.libraryReference.findFirst.mockResolvedValueOnce(ref).mockResolvedValueOnce(null);
    expect(await handle(request("inspect", {id:"r-1"}))).toMatchObject({text:expect.stringContaining("reference_unavailable"),images:[]});
  });
  it("registers local SDK tool objects, passes inline image parts and leaves the saved message redacted", async () => {
    const {handle} = setup();
    const channel = Object.assign(new EventEmitter(), {connected:true,send: (req: unknown) => { void handle(req).then(res => channel.emit("message",res)); }});
    const persisted = vi.fn();
    const delivered = vi.fn();
    const allowlist = ["read"];
    const create = vi.fn(async ({additionalTools}) => ({ tools: additionalTools.filter((t: {name: string}) => allowlist.includes(t.name)), persistMessage:persisted }));
    const session = await createSessionWithReferenceTools(create, allowlist, { referenceTools:true, delivered, settings:{additionalTools:[]} }, {channel});
    expect(allowlist).toEqual(["read"]);
    expect(session.tools.map((t: {name: string}) => t.name)).toEqual(["ozzy_reference_search","ozzy_reference_inspect"]);
    const tool = session.tools[1];
    const result = await tool.execute({id:"r-1",momentId:"m-1"});
    expect(result.content).toContainEqual({ type:"image",data:jpeg.toString("base64"),mediaType:"image/jpeg" });
    expect(delivered).toHaveBeenCalledWith(expect.objectContaining({imageParts:1}));
    const other = {type:"tool_result",toolCallId:"command",content:"normal tool output"};
    await session.persistMessage({role:"tool",content:[{type:"tool_result",toolCallId:"a",content:result.content},other]});
    expect(persisted.mock.calls[0]?.[0]).toMatchObject({role:"tool",content:[{type:"tool_result",toolCallId:"a",content:[{type:"text",text:expect.stringContaining("omitted")}]},other]});
    expect(JSON.stringify(persisted.mock.calls)).not.toContain(jpeg.toString("base64"));
  });
});
