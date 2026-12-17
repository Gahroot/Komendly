import { fromMinorUnits, toMinorUnits } from './publish-options';
import { suggestedMonthlyLimitMajor, validateLimitMajor } from '../running/limit';

export const stages = ['Goal','Audience','Account','Ads','Budget','Review'] as const;
export type Stage = typeof stages[number] | 'Status';
export function campaignSteps(direct:boolean): readonly Stage[] {
  return direct ? stages : ['Goal','Audience','Budget','Review'];
}

/** The person picks a total, but Meta takes an amount for EACH placement group. Never round up. */
export function campaignBudget(total:string, sets:number, currency:string, monthly?:string) {
  const invalid={ok:false as const, error:'Enter a positive daily amount in your account currency.'};
  if(!/^\d{1,9}(\.\d{1,2})?$/.test(total)||!Number.isInteger(sets)||sets<1||sets>2)return invalid;
  const amount = toMinorUnits(Number(total),currency);
  if(amount<=0||fromMinorUnits(amount,currency)!==Number(total)||amount>100000000*sets)return invalid;
  if(amount%sets!==0)return {ok:false as const,error:'Choose a total that splits evenly between both ad sets.'};
  const perSet = amount/sets;
  const suggested=String(suggestedMonthlyLimitMajor(fromMinorUnits(perSet,currency),sets));
  const limit=validateLimitMajor(monthly??suggested,currency);
  // The limit pauses the whole workspace early, so a 30-day estimate above it means ads stop mid-month.
  const pausesEarly=limit.ok&&limit.minor<amount*30;
  return {ok:true as const,amount,perSet,sets,estimate:amount*30,suggested,limit,pausesEarly};
}
