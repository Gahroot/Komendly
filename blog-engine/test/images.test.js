import test from 'node:test';
import assert from 'node:assert/strict';
import { generateHeroImage, heroBrief } from '../src/images.js';
import { validatePost, imageIssues } from '../src/validator.js';
import { parsePost, serializePost } from '../src/frontmatter.js';
import { goodPost } from './fixtures.js';

const log = { log() {}, error() {} };
const IMAGE = { src: '/blog/komendly-vs-adcreative-ai/hero.jpg', alt: 'Illustration of two ad workbenches side by side comparing AI ad generators', width: 1600, height: 900 };

test('not logged in to Codex -> no image, no network call', async () => {
  let called = false;
  assert.equal(await generateHeroImage(goodPost(), { env: {}, creds: null, fetchImpl: async () => { called = true; }, log }), null);
  assert.equal(called, false);
  assert.equal(await generateHeroImage(goodPost(), { env: { BLOG_HERO_IMAGES: 'off' }, creds: { token: 't' }, fetchImpl: async () => { called = true; }, log }), null);
  assert.equal(called, false);
});

test('generates the hero via Codex images (subscription), from the writer brief', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { status: 200, text: async () => JSON.stringify({ data: [{ b64_json: Buffer.from('png').toString('base64') }] }) }; };
  const post = { ...goodPost(), image_brief: { scene: 'two workbenches turning web pages into ad cards', alt: 'Illustration of two workbenches turning web pages into ad cards' } };
  const r = await generateHeroImage(post, { env: {}, creds: { token: 'tok', accountId: 'acc' }, fetchImpl, encode: async (b) => Buffer.concat([Buffer.from('jpg:'), b]), log });
  assert.equal(calls[0].url, 'https://chatgpt.com/backend-api/codex/images/generations');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].init.headers['chatgpt-account-id'], 'acc');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'gpt-image-2');
  assert.match(body.prompt, /no text/i);
  assert.match(body.prompt, /two workbenches/);
  assert.equal(r.file.path, 'public/blog/komendly-vs-adcreative-ai/hero.jpg');
  assert.equal(r.file.data.toString(), 'jpg:png');
  assert.equal(r.cost, 0);
  assert.deepEqual(r.image, { src: '/blog/komendly-vs-adcreative-ai/hero.jpg', alt: post.image_brief.alt, width: 1600, height: 900 });
  assert.deepEqual(imageIssues(r.image), []);
});

test('5xx retried then succeeds; 4xx / network exhaustion -> null (the post still ships)', async () => {
  let n = 0;
  const flaky = async () => (++n < 3 ? { status: 502, text: async () => 'bad gateway' } : { status: 200, text: async () => JSON.stringify({ data: [{ b64_json: 'cG5n' }] }) });
  const ok = await generateHeroImage(goodPost(), { env: {}, creds: { token: 't' }, fetchImpl: flaky, encode: async (b) => b, sleep: async () => {}, log });
  assert.ok(ok); assert.equal(n, 3);
  const refused = async () => ({ status: 429, text: async () => '{"error":{"type":"usage_limit_reached"}}' });
  assert.equal(await generateHeroImage(goodPost(), { env: {}, creds: { token: 't' }, fetchImpl: refused, sleep: async () => {}, log }), null);
  assert.equal(await generateHeroImage(goodPost(), { env: {}, creds: { token: 't' }, fetchImpl: async () => { throw new Error('timeout'); }, sleep: async () => {}, log }), null);
});

test('missing/unusable brief falls back to a topic scene with descriptive alt', () => {
  const b = heroBrief({ ...goodPost(), image_brief: { scene: 'x', alt: 'image' } });
  assert.match(b.scene, /komendly vs adcreative\.ai/);
  assert.deepEqual(imageIssues({ ...IMAGE, alt: b.alt }), []);
});

test('validator: an image needs descriptive alt text and dimensions; image round-trips through YAML', () => {
  const file = 'content/blog/komendly-vs-adcreative-ai.md';
  assert.deepEqual(validatePost(goodPost({ image: IMAGE }), { filename: file }), []);
  assert.match(validatePost(goodPost({ image: { ...IMAGE, alt: '' } }), { filename: file }).join(), /image needs alt text/);
  assert.match(imageIssues({ ...IMAGE, alt: 'image' }).join(), /too generic/);
  assert.match(imageIssues({ ...IMAGE, alt: 'hero-shot-final.png' }).join(), /too generic/);
  assert.match(imageIssues('/blog/x.png').join(), /must be \{src, alt, width, height\}/);
  assert.match(imageIssues({ ...IMAGE, width: 0 }).join(), /image.width/);
  const back = parsePost(serializePost(goodPost({ image: IMAGE })));
  assert.deepEqual(back.image, IMAGE);
  assert.deepEqual(parsePost(serializePost(goodPost())).image, undefined);
});
