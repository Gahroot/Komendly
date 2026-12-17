import {describe,it,expect} from 'vitest';
import {campaignBudget,campaignSteps} from '../wizard';
it('never pushes a planning-only user through the connection or ad account steps',()=>{
  expect(campaignSteps(false)).toEqual(['Goal','Audience','Budget','Review']);
  expect(campaignSteps(true)).toEqual(['Goal','Audience','Account','Ads','Budget','Review']);
});
it('keeps the same total daily spend when a second placement group is added',()=>{
  expect(campaignBudget('10',1,'USD')).toMatchObject({perSet:1000,estimate:30000,limit:{minor:30000}});
  expect(campaignBudget('10',2,'USD','125')).toMatchObject({perSet:500,estimate:30000,limit:{minor:12500}});
  expect(campaignBudget('200',2,'JPY')).toMatchObject({perSet:100,estimate:6000});
  expect(campaignBudget('15',1,'USD','0')).toMatchObject({limit:{ok:false}});
});
it('blocks lossy, zero, negative and invalid amounts',()=>{
  for(const value of ['10.01','0','5.005','-5','abc','2e3','','2000001'])expect(campaignBudget(value,2,'USD').ok).toBe(false);
  expect(campaignBudget('5.25',1,'JPY').ok).toBe(false);
});

describe('campaignBudget monthly limit', () => {
  it('flags a daily pace that would hit the monthly limit early', () => {
    const over = campaignBudget('15', 1, 'USD', '300');
    const fits = campaignBudget('10', 1, 'USD', '300');
    expect(over.ok && over.pausesEarly).toBe(true);
    expect(fits.ok && fits.pausesEarly).toBe(false);
  });
});
