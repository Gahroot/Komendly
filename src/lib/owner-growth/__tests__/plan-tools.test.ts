import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlanTools } from '@/components/ads/growth/plan-tools';
import { ADS_PLANS, ADS_TOPUPS, PLANS_FOR_SALE } from '@/lib/ads/billing-config';
import { creditCost } from '@/lib/ads/run';
import { studioCharge } from '@/lib/studio/contracts';
import { comparePlans, creditEstimate, readCount } from '../plan-tools';

const empty = { statics: '', animated: '', short: '', long: '' };

describe('monthly credit estimate', () => {
  it('matches billed single-size statics, animation and both Studio rates across the 30s boundary', () => {
    const video = (seconds: number) => studioCharge({ seconds, priorRenders: 0, sessionFree: false, freeVideosLeft: 0, isPaidWorkspace: true }).credits;
    const total = creditCost({ staticCount: 2, ratios: ['4:5', '1:1'], motionCount: 2 }) + video(30) + video(31);
    const result = creditEstimate({ statics: '4', animated: '2', short: '1', long: '1' }, total);
    expect(total).toBe(27);
    expect(result).toMatchObject({ monthly: total, subtotals: [4, 10, 5, 8], difference: 0, packs: [
      { credits: 10, months: 0, left: 10 }, { credits: 30, months: 1, left: 3 },
    ] });
    expect(result?.summary).toContain('27 credits');
  });

  it('separates no balance data, zero and surplus, without adding the balance to a pack', () => {
    const mix = { ...empty, statics: '4' };
    expect(creditEstimate(mix, null)?.difference).toBeNull();
    expect(creditEstimate(mix, 0)?.difference).toBe(-4);
    expect(creditEstimate(mix, 11)).toMatchObject({ difference: 7, packs: [
      { credits: 10, months: 2, left: 2 }, { credits: 30, months: 7, left: 2 },
    ] });
    expect(creditEstimate({ ...empty, animated: '1' }, null)?.packs).toEqual(
      ADS_TOPUPS.map(({ credits }) => ({ credits, months: credits / 5, left: 0 })),
    );
  });

  it('does not divide by zero or present invalid counts as free work', () => {
    expect(creditEstimate(empty, 0)).toMatchObject({ monthly: 0, packs: [], summary: '' });
    expect(readCount('9999')).toBe(9999);
    for (const statics of ['-1', '0.5', '1e2', '10000', 'Infinity', 'a']) {
      expect(creditEstimate({ ...empty, statics }, null)).toBeNull();
    }
  });
});

describe('plan features', () => {
  it('rejects empty, duplicate, unavailable, pack and three-plan selections', () => {
    for (const keys of [[], ['starter', 'starter'], ['agency', 'unknown'], ['topup_10'], ['starter', 'agency', 'ad_department']]) {
      expect(comparePlans(keys)).toBeNull();
    }
    for (const plan of ADS_PLANS.filter(plan => plan.hiddenForNewBuyers)) expect(comparePlans([plan.key])).toBeNull();
  });

  it('shows single-plan details and only different rows for every pair, in the chosen order', () => {
    for (const first of PLANS_FOR_SALE) {
      const single = comparePlans([first.key])!;
      expect(single.names).toEqual([first.name]);
      expect(single.rows.length).toBeGreaterThan(1);
      expect(JSON.stringify(single)).not.toMatch(/\$|USD|price|upgrade|1200|3000/i);
      for (const second of PLANS_FOR_SALE.filter(plan => plan !== first)) {
        const pair = comparePlans([first.key, second.key])!;
        const other = comparePlans([second.key])!;
        expect(pair.names).toEqual([first.name, second.name]);
        expect(pair.rows.length).toBeGreaterThan(0);
        expect(pair.rows).toEqual(single.rows.map(({ label, values }, i) => ({ label, values: [...values, ...other.rows[i].values] }))
          .filter(row => row.values[0] !== row.values[1]));
      }
    }
  });

  it('distinguishes client capacity from managed Meta lead ads', () => {
    const agency = comparePlans(['agency', 'ad_department'])!;
    expect(agency.managed).toBe(false);
    expect(agency.rows.map(row => row.values)).toEqual([['50× Starter', '20× Starter'], ['3', '0'], ['4', '1'], ['3', '1']]);
    if (PLANS_FOR_SALE.some(plan => plan.key === 'autopilot')) {
      const managed = comparePlans(['ad_department', 'autopilot'])!;
      expect(managed.rows).toEqual([{ label: 'Who runs the ads', values: ['You approve and post', expect.stringContaining('Meta')] }]);
    }
  });

  it('renders two closed tools without auto-attaching context or submitting the parent form', () => {
    const onContext = vi.fn();
    const html = renderToStaticMarkup(createElement(PlanTools, { balance: 0, onContext }));
    expect(onContext).not.toHaveBeenCalled();
    expect(html.match(/<details/g)).toHaveLength(2);
    expect(html).toContain('type="button"');
    expect(html).not.toMatch(/<details[^>]* open|type="submit"|\$|href=/);
  });
});
