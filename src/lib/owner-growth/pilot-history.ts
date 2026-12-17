import { z } from 'zod';
export const feedbackSchema = z.enum(['answered','unclear','price','missing']);
export const rateReply = z.strictObject({attemptId:z.string().min(1).max(120),rating:feedbackSchema});
export const factSchema = z.string().trim().min(5).max(300).refine(s=>!/(?:https?:|www\.|@|[$£€]|\b(?:dollars?|guarantee[ds]?|usd|gbp|eur)\b|\d[\d ()-]{7,}\d)/i.test(s));
export function redactQuestion(message:string){
  return message.replace(/(?:https?:\/\/|www\.)\S+|\b[^\s@]+@[^\s@]+|\+?\d[\d .()\-]{6,}\d|\b\d+\s+[A-Za-z ]{1,50}\s+(?:street|road|drive|lane|avenue|ave|blvd|st|rd)\b/gi,'[removed]')
    .replace(/\b(my name is|call me|i am|i'm)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/gi,'[name removed]').slice(0,1200);
}
export function detailsOf(value:unknown):Record<string,unknown>{
  return value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
export function historyRow(row:{message:string|null;receivedAt:Date;details:unknown;outcome:string|null;outcomeEvidence:string|null;outcomeLink:string|null;outcomeAt:Date|null;attempts:{state:string;sentAt:Date|null;providerRef:string|null;evidence:unknown}[]}){
  const sent=row.attempts.find(a=>a.sentAt && a.providerRef && ['sent','confirmed'].includes(a.state));
  const rating=feedbackSchema.safeParse(detailsOf(row.details).buyer_rating);
  return {message:redactQuestion(row.message??''),at:row.receivedAt.toISOString(),
    feedback:sent && rating.success?rating.data:null,
    handoff:row.attempts.some(a=>a.state==='needs_approval'||Boolean(detailsOf(a.evidence).handoffReason)),
    paid:Boolean(sent?.sentAt && row.outcomeAt && sent.sentAt<row.outcomeAt && row.outcome==='won' && row.outcomeEvidence==='provider' && row.outcomeLink==='reference')};
}
