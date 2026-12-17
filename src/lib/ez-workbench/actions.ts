import { z } from "zod";
import { NextRequest } from "next/server";
import { POST as login } from "@/app/api/ads/auth/login/route";
import { AdsHttpError } from "@/lib/ads/workspace";
import { getCookieUser } from "@/lib/auth";
import { openReference, searchLibrary } from "@/lib/reference-library/catalog-server";
import { findReferences, inspectionId, planInput, readReference, requestEvidence } from "@/lib/reference-library/contracts";
import { queueReferenceInspection, readReferenceInspection } from "@/lib/reference-library/inspection-server";
import { WorkbenchError, createWorkbench, workbenchActionFactory, type JSONSchema } from "./runtime";

import { publicLeadsInput, saveInput } from "@/lib/reference-library/research";
import { saveReferenceMoment, savedReferenceMoments } from "@/lib/reference-library/selections-server";
import { planFromReferences } from "@/lib/reference-library/plan-server";
import { browsePublicLeads } from "@/lib/reference-library/research-server";
import { referenceId } from "@/lib/reference-library/contracts";
import { studioResearchInput } from "@/lib/studio/research";
import { runStudioResearch } from "@/lib/studio/research-server";

import { pilotEligible } from "@/lib/owner-growth/internal-pilot";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { prisma as deskDb } from "@/lib/prisma";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { siteQuestion, siteQuestionMode, submitSiteQuestion } from "@/lib/owner-growth/site-question-server";
import { replyLimits } from "@/lib/owner-growth/enforce";
import { stopTriggersSchema } from "@/lib/owner-growth/contracts";
import { completedWork } from "@/lib/ops/self/execution";
import { unattendedFrom } from "@/lib/ops/self/scorecard";

// Pure simulation: supplied receipts only; never expose owner data via a test adapter.
import {summarizePackTest} from '@/lib/ops/self/pack-outcomes';
const packCohort=z.object({cases:z.array(z.object({arm:z.enum(['guide','preview']),ageDays:z.number().int().min(0).max(365),checkout:z.boolean(),paid:z.boolean(),refunded:z.boolean()})).max(500)});
const desk = z.object({ workspace: z.string().min(1).max(128).optional() });
import { comparePlans,creditEstimate } from '@/lib/owner-growth/plan-tools';
import { matchQuestionDemo } from '@/lib/owner-growth/question-demo';
import { recurringTopics,blockerInsights } from '@/lib/owner-growth/teaching';
import { rehearse } from '@/lib/owner-growth/rehearsal';
import { feedbackSchema } from '@/lib/owner-growth/pilot-history';
import { parseBrief } from '@/lib/owner-growth/contracts';
const planning = z.object({ counts:z.object({statics:z.string(),animated:z.string(),short:z.string(),long:z.string()}), balance:z.number().nullable(), question:z.string(), plans:z.array(z.string()).max(2) });
const deskScenario=z.object({cap:z.number().int().min(1).max(5),history:z.array(z.object({message:z.string().max(1200),at:z.iso.datetime(),feedback:feedbackSchema.nullable(),paid:z.boolean(),handoff:z.boolean()})).max(500)});
const simulatedLimits = z.object({ standing: stopTriggersSchema, exact: stopTriggersSchema.optional() });
const simulatedDay = z.object({ day: z.iso.date(), interventions: z.number().int().nonnegative(), receipts: z.array(z.object({ name: z.string(), props: z.record(z.string(), z.unknown()) })).max(100) });

const studioRequest = z.object({ sessionId: referenceId, research: studioResearchInput });

const schema = (x: z.ZodType): JSONSchema => z.toJSONSchema(x, { io: "input" }) as unknown as JSONSchema;

const action = workbenchActionFactory<{ id: string }>();
import {campaignBudget,campaignSteps} from '@/lib/ads/meta/wizard';
import { metaSetup } from "@/lib/ads/meta/setup-server";
const budgetRequest=z.object({daily:z.string().max(14),sets:z.number().int().min(1).max(2),currency:z.string().regex(/^[A-Z]{3}$/),monthly:z.string().max(8).optional()});
const setupRequest = z.object({});
const credentials = z.object({ email: z.email(), password: z.string().min(1).max(200) });

export const workbench = createWorkbench({
  app: "komendly",
  actions: [
    action({name:'ads.metaBudget',kind:'query',auth:'none',description:'Split the campaign’s daily total across placement groups without submitting an ad.',
      input:{parse:budgetRequest.parse,jsonSchema:schema(budgetRequest)},run:async ({daily,sets,currency,monthly})=>campaignBudget(daily,sets,currency,monthly)}),
    action({ name:"ads.metaSetup",kind:"query",auth:"session",description:"Read the current owner's Meta setup and campaign readiness without publishing.",
      input:{ parse:setupRequest.parse,jsonSchema:schema(setupRequest) },run:async()=>{
        const data=await metaSetup();
        return { state:data.state, steps:campaignSteps(['connected','connect','retry'].includes(data.state)), readyPacks:"packs" in data ? data.packs.length : 0, selected:data.state==="connected" && !!data.account && !!data.page };
      }}),
    action({name:'growth.packOutcomes',kind:'query',auth:'none',description:'Compute the saved-pack test verdict using synthetic receipts only.',
      input:{parse:packCohort.parse,jsonSchema:schema(packCohort)},run:async ({cases})=>{
        const now=Date.now();
        return summarizePackTest(cases.map(({ageDays,...r})=>({...r,enrolledAt:now-ageDays*86400000})),now);
      }}),
    action({name:'growth.planPreview',kind:'query',auth:'none',description:'Compare public plans, estimate a workload and select the contextual walkthrough.',
      input:{parse:planning.parse,jsonSchema:schema(planning)},run:async ({counts,balance,question,plans})=>({estimate:creditEstimate(counts,balance),comparison:comparePlans(plans),demo:matchQuestionDemo(question)})}),
    action({name:'growth.rehearse',kind:'query',auth:'none',description:'Preview history, themes and buyer feedback with synthetic questions only.',
      input:{parse:deskScenario.parse,jsonSchema:schema(deskScenario)},run:async ({history,cap})=>({topics:recurringTopics(history),feedback:blockerInsights(history),simulation:rehearse({history,brief:parseBrief({businessName:'Komendly'}),cap,quietHours:null})})}),
    action({ name: "growth.practiceQuestion", kind: "command", auth: "none", description: "Submit a synthetic pricing question to the loopback practice desk only.",
      input: { parse: siteQuestion.parse, jsonSchema: schema(siteQuestion) },
      run: async (input) => {
        if (siteQuestionMode() !== "practice") throw new WorkbenchError("forbidden", "Requires an isolated practice desk.");
        return submitSiteQuestion(input);
      },
    }),
    action({ name: "growth.desk", kind: "query", auth: "session", description: "Resolve the active owner desk through its normal membership guard.",
      input: { parse: desk.parse, jsonSchema: schema(desk) },
      run: async ({ workspace }) => {
        const a = await requireTeamAccess({ deskWorkspace: workspace });
        const service = await deskDb.growthService.findUnique({where:{workspaceId:a.workspace.id},select:{siteUrl:true,briefConfirmedAt:true,status:true}});
        return { name: a.workspace.name, role: a.role, paid:isPaidWorkspace(a.workspace), paused:service?.status === 'paused', websitePilot:Boolean(service && pilotEligible(a.workspace.id,a.workspace,service)) };
      },
    }),
    action({ name: "growth.replyLimits", kind: "query", auth: "none", description: "Check the effective limits for a synthetic reply approval without contacting anyone.",
      input: { parse: simulatedLimits.parse, jsonSchema: schema(simulatedLimits) },
      run: async ({ standing, exact }) => replyLimits(standing, exact),
    }),
    action({ name: "ops.simulateDay", kind: "query", auth: "none", description: "Evaluate synthetic receipts using the scorecard's confirmed-work rules.",
      input: { parse: simulatedDay.parse, jsonSchema: schema(simulatedDay) },
      run: async ({ day, interventions, receipts }) => {
        const actions = completedWork(receipts.map(r => ({ ...r, createdAt: new Date(day) }))).get(day) ?? 0;
        return { actions, result: unattendedFrom([{day, actions, interventions, exceptional: interventions}]) };
      },
    }),
    action({ name: "auth.login", kind: "command", auth: "none", description: "Sign in through Komendly’s existing dashboard login.",
      input: { parse: credentials.parse, jsonSchema: schema(credentials) },
      run: async (input, ctx) => {
        const response = await login(new NextRequest(new URL("/api/ads/auth/login", ctx.request.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
        if (!response.ok) throw new WorkbenchError("unauthorized", "Komendly login did not create a session.");
        for (const cookie of response.headers.getSetCookie()) ctx.setCookie(cookie);
        return { signedIn: true };
      },
    }),
    action({ name: "studio.referenceResearch", kind: "command", auth: "session", description: "Exercise native Ozzy research with the real Studio workspace gate.",
      input: { parse: studioRequest.parse, jsonSchema: schema(studioRequest) }, run: ({ sessionId, research }) => runStudioResearch(sessionId, research),
    }),
    action({ name: "references.search", kind: "query", auth: "session", description: "Search and browse eligible audiovisual references.",
      input: { parse: findReferences.parse, jsonSchema: schema(findReferences) }, run: searchLibrary,
    }),
    action({ name: "references.open", kind: "query", auth: "session", description: "Open a reference’s evidence and source citation.",
      input: { parse: readReference.parse, jsonSchema: schema(readReference) }, run: openReference,
    }),
    action({ name: "references.saved", kind: "query", auth: "session", description: "Read this workspace’s saved reference moments.",
      input: { parse: z.object({}).parse, jsonSchema: schema(z.object({})) }, run: async () => ({ items: await savedReferenceMoments() }),
    }),
    action({ name: "references.save", kind: "command", auth: "session", description: "Save a reference moment with a workspace note.",
      input: { parse: saveInput.parse, jsonSchema: schema(saveInput) }, run: saveReferenceMoment,
    }),
    action({ name: "references.plan", kind: "command", auth: "session", description: "Build an original editable timed plan with the existing Codex subscription.",
      input: { parse: planInput.parse, jsonSchema: schema(planInput) }, run: planFromReferences,
    }),
    action({ name: "references.discovery", kind: "query", auth: "session", description: "Browse link-only official launches and portfolios.",
      input: { parse: publicLeadsInput.parse, jsonSchema: schema(publicLeadsInput) }, run: browsePublicLeads,
    }),
    action({ name: "references.inspect", kind: "command", auth: "session", description: "Request exact source frames or an eligible listening range.",
      input: { parse: requestEvidence.parse, jsonSchema: schema(requestEvidence) }, run: queueReferenceInspection,
    }),
    action({ name: "references.inspection", kind: "query", auth: "session", description: "Read the current state of a source inspection.",
      input: { parse: inspectionId.parse, jsonSchema: schema(inspectionId) }, run: ({ id }) => readReferenceInspection(id),
    }),
  ],
  resolveSession: async () => { const user = await getCookieUser(); return user ? { id: user.id } : null; },
  mapError: (error) => {
    if (error instanceof AdsHttpError) return new WorkbenchError(error.status === 401 ? "unauthorized" : error.status === 403 ? "forbidden" : error.status === 404 ? "not_found" : "internal", error.message);
  },
});
