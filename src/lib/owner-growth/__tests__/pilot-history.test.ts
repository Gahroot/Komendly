import {it,expect} from 'vitest';
import {historyRow,factSchema,rateReply} from '../pilot-history';
const row={message:'Contact me at email@example.invalid or 800-555-0123 or https://host.test. Can I make videos?',receivedAt:new Date(50),details:{buyer_rating:'unclear'},attempts:[{state:'sent',sentAt:new Date(100),providerRef:'receipt',evidence:{}}],outcome:'won',outcomeEvidence:'provider',outcomeLink:'reference',outcomeAt:new Date(200)};
it('excludes contact details and separates delivered feedback from inferred purchase intent',()=>{
  expect(historyRow(row).message).not.toMatch(/example|https|555/);
  expect(historyRow(row)).toMatchObject({feedback:'unclear',paid:true});
  expect(historyRow({...row,outcomeLink:'association'}).paid).toBe(false);
  expect(historyRow({...row,attempts:[]})).toMatchObject({paid:false,feedback:null});
  expect(historyRow({...row,outcomeAt:new Date(90)}).paid).toBe(false);
});
it('accepts only product facts and known buyer categories',()=>{
  expect(factSchema.safeParse('Studio makes short videos.').success).toBe(true);
  expect(factSchema.safeParse('Get $20 off!').success).toBe(false);
  expect(rateReply.safeParse({attemptId:'a',rating:'paid'}).success).toBe(false);
});
