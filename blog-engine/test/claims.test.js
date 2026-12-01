import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { claimsLint } from '../src/claims.js';
import { parseAutopilotOnSale, parseBillingConfig, buildKnowledge, loadKnowledge, runtimeKnowledge } from '../src/knowledge.js';
import { goodPost } from './fixtures.js';

const fixture = readFileSync(new URL('./fixtures/billing-config.ts', import.meta.url), 'utf8');
const file = readFileSync(new URL('../knowledge/komendly.md', import.meta.url), 'utf8');

test('billing-config.ts parsing (live prices from main) replaces the fallback list', async () => {
  assert.deepEqual(parseBillingConfig(fixture), { plans: [{ name: 'Starter', price: 39, credits: 15 }, { name: 'Growth', price: 99, credits: 45 }], topups: [{ name: '10 credits', price: 25, credits: 10 }] });
  const k = buildKnowledge(file, parseBillingConfig(fixture));
  assert.equal(k.source, 'billing-config.ts (main)');
  assert.match(k.text, /plan: Starter \| price: 39/);
  assert.doesNotMatch(k.text, /price: 49/);
  assert.equal(loadKnowledge().source, 'fallback');
  const gh = async (m, route) => { assert.match(route, /contents\/src\/lib\/ads\/billing-config\.ts\?ref=main$/); return { content: Buffer.from(fixture).toString('base64') }; };
  assert.equal((await runtimeKnowledge({ GITHUB_TOKEN: 't' }, gh)).plans[0].price, 39);
  assert.equal((await runtimeKnowledge({ GITHUB_TOKEN: 't' }, async () => { throw new Error('502'); })).source, 'fallback');
});

test('claims lint: clean post passes with fallback facts; Komendly price checked against runtime facts', () => {
  assert.deepEqual(claimsLint(goodPost(), { knowledge: loadKnowledge() }), []);
  const live = buildKnowledge(file, parseBillingConfig(fixture));
  assert.match(claimsLint(goodPost(), { knowledge: live }).join('\n'), /Komendly price \$49 is not in the product facts/);
});

test('claims lint catches invented stats, counts, testimonials, undated/uncited competitor prices, disparagement', () => {
  const k = loadKnowledge();
  const lint = (body) => claimsLint(goodPost({ body }), { knowledge: k }).join('\n');
  assert.match(lint('Komendly costs $59 a month.'), /Komendly price \$59/);
  assert.match(lint('Over 10,000 businesses use Komendly.'), /customer\/user count/);
  assert.match(lint('Komendly is rated 4.9 out of 5 stars.'), /rating/);
  assert.match(lint('Komendly ads increase CTR by 35%.'), /performance stat/);
  assert.match(lint('79% of consumers prefer video.'), /statistic without a citation/);
  assert.match(lint('AdCreative.ai costs $39 per month.[^1]'), /not dated "as of/);
  assert.match(lint('AdCreative.ai costs $39 per month as of November 2026.'), /without a citation/);
  assert.match(lint('AdCreative.ai is a scam.'), /disparaging/);
  assert.match(lint('Komendly gives 20 free static ads in the free trial.'), /10 static \+ 1 animated/);
  assert.match(lint('Komendly can publish your ads to TikTok.'), /only publishes to Meta/);
  assert.equal(lint('79% of marketers test creatives weekly.[^2]'), '');
});

test('claims lint blocks the hard-rule regressions: one-click publishing, Growth-and-Scale tie, email verification required', () => {
  const k = loadKnowledge();
  const lint = (body) => claimsLint(goodPost({ body }), { knowledge: k }).join('\n');
  assert.match(lint('Komendly offers one-click publish to Meta on Growth and Scale plans.'), /never claim one-click publishing/);
  assert.match(lint('Komendly offers one-click publish to Meta on Growth and Scale plans.'), /Growth and Scale/);
  assert.match(lint('Komendly free trial: email verification is required.'), /email verification is not required/);
  assert.doesNotMatch(lint('Komendly does not offer one-click publishing; Meta publishing is set up with you on Growth Autopilot.'), /never claim one-click/);
});

test('Growth Autopilot paused (1 Dec 2026): knowledge drops it, the lint blocks done-for-you, one switch brings it back', async () => {
  assert.equal(parseAutopilotOnSale('export const AUTOPILOT_ON_SALE: boolean = false || (x === "1");'), false);
  assert.equal(parseAutopilotOnSale('export const AUTOPILOT_ON_SALE: boolean = true;'), true);
  assert.equal(parseAutopilotOnSale(fixture), null);
  const paused = loadKnowledge();
  assert.equal(paused.autopilotOnSale, false);
  assert.doesNotMatch(paused.text, /Lead paid plan \(done for you\)|\[autopilot-/);
  assert.match(paused.text, /paused for new buyers/);
  assert.ok(!paused.plans.some((p) => p.name === 'Growth Autopilot'));
  const lint = (body, k = paused) => claimsLint(goodPost({ body }), { knowledge: k }).join('\n');
  assert.match(lint('Komendly costs $297 a month.'), /Komendly price \$297/);
  assert.match(lint("Hire Ozzy's AI Marketing Team and we run your ads."), /Growth Autopilot \(done for you\) is paused/);
  assert.match(lint('Komendly will run your ads for you.'), /is paused/);
  assert.equal(lint('Ozzy Ad Department makes fresh ads from your website every week; you post them yourself.'), '');
  const onSale = buildKnowledge(file, null, true);
  assert.match(onSale.text, /Lead paid plan \(done for you\)/);
  assert.doesNotMatch(onSale.text, /paused for new buyers/);
  assert.ok(onSale.plans.some((p) => p.name === 'Growth Autopilot'));
  assert.doesNotMatch(lint("Hire Ozzy's AI Marketing Team and we run your ads.", onSale), /is paused/);
  const gh = async () => ({ content: Buffer.from('export const AUTOPILOT_ON_SALE: boolean = true;\n' + fixture).toString('base64') });
  assert.equal((await runtimeKnowledge({ GITHUB_TOKEN: 't' }, gh)).autopilotOnSale, true);
});
