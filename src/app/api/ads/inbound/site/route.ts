import { NextResponse } from 'next/server';
import { clientIpFromHeaders } from '@/lib/ads/meta-ip';
import { AdsHttpError } from '@/lib/ads/workspace';
import { rateDelivered,visitorQuestions } from '@/lib/owner-growth/pilot-history-server';
import {rateReply} from '@/lib/owner-growth/pilot-history';
import { getCookieUser } from '@/lib/auth';
import { availableTo, siteQuestionMode, submitSiteQuestion } from '@/lib/owner-growth/site-question-server';

// Public inbound prefix. This only records a question. The existing worker drafts
// from the durable row and rechecks every sending rule before it can act.
export async function GET() {
  const workspace = process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim();
  const visitor = workspace && siteQuestionMode() ? await getCookieUser() : null;
  const [history, credit] = workspace && visitor?.emailVerifiedAt
    ? await Promise.all([visitorQuestions(workspace, visitor), availableTo(visitor.id)])
    : [{}, false];
  const email = credit && visitor ? visitor.email : null;
  return NextResponse.json({ email, ...history }, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } });
}

export async function POST(req:Request) { return submit(req,false); }
export async function PATCH(req:Request) { return submit(req,true); }
async function submit(req:Request, feedback:boolean) {
  const mode = siteQuestionMode();
  const origin = req.headers.get('origin');
  if (!mode || !origin || (mode === 'practice' ? !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin) : !['https://www.komendly.com','https://komendly.com'].includes(origin))
      // Next rewrites loopback to localhost in req.url. Compare to the browser's actual Host.
      || new URL(origin).host !== req.headers.get('host') || (mode === 'live' && new URL(req.url).protocol !== 'https:')) return NextResponse.json({ok:false},{status:403});
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return NextResponse.json({ok:false},{status:415});
  if (!req.body || Number(req.headers.get('content-length')) > 8192) return NextResponse.json({ok:false},{status:413});
  try {
    const reader = req.body.getReader();
    const chunks:Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > 8192) { await reader.cancel(); return NextResponse.json({ok:false},{status:413}); }
      chunks.push(chunk.value);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (feedback) {
      const workspace=process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim();
      const user=await getCookieUser();
      const parsed=rateReply.safeParse(body);
      if (!workspace || !user?.emailVerifiedAt || !parsed.success) return NextResponse.json({ok:false},{status:403});
      return NextResponse.json(await rateDelivered(workspace,user,parsed.data),{headers:{'Cache-Control':'private, no-store'}});
    }
    const receipt = await submitSiteQuestion(body,clientIpFromHeaders(req.headers), mode === 'live' ? await getCookieUser() : null);
    return NextResponse.json({ok:true,practice:receipt.practice},{headers:{'Cache-Control':'no-store'}});
  } catch (error) {
    const status = error instanceof SyntaxError ? 400 : error instanceof AdsHttpError && [403,409,422,429].includes(error.status) ? error.status : 503;
    return NextResponse.json({ok:false},{status});
  }
}
