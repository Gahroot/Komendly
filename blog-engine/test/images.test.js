import test from 'node:test';
import assert from 'node:assert/strict';
import { generateHeroImage, heroBrief, heroImageConfigured } from '../src/images.js';
import { validatePost, imageIssues } from '../src/validator.js';
import { parsePost, serializePost } from '../src/frontmatter.js';
import { goodPost } from './fixtures.js';

const log = { log() {}, error() {} };
const IMAGE = { src: '/blog/komendly-vs-adcreative-ai/hero.jpg', alt: 'Illustration of two ad workbenches side by side comparing AI ad generators', width: 1600, height: 900 };

test('no FAL key -> no image, no network call', async () => {
  assert.equal(heroImageConfigured({}), false);
  let called = false;
  assert.equal(await generateHeroImage(goodPost(), { env: {}, fetchImpl: async () => { called = true; }, log }), null);
  assert.equal(called, false);
});

test('generates the hero from the writer brief; reads the key at call time', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://fal.run/')) return { ok: true, json: async () => ({ images: [{ url: 'https://cdn.example/x.png' }] }) };
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  };
  const post = { ...goodPost(), image_brief: { scene: 'two workbenches turning web pages into ad cards', alt: 'Illustration of two workbenches turning web pages into ad cards' } };
  const r = await generateHeroImage(post, { env: { FAL_API_KEY: 'k' }, fetchImpl, encode: async () => Buffer.from('jpg'), log });
  assert.equal(calls[0].init.headers.authorization, 'Key k');
  const body = JSON.parse(calls[0].init.body);
  assert.match(body.prompt, /no text/i);
  assert.match(body.prompt, /two workbenches/);
  assert.equal(body.aspect_ratio, '16:9');
  assert.deepEqual(r.file, { path: 'public/blog/komendly-vs-adcreative-ai/hero.jpg', data: Buffer.from('jpg') });
  assert.deepEqual(r.image, { src: '/blog/komendly-vs-adcreative-ai/hero.jpg', alt: post.image_brief.alt, width: 1600, height: 900 });
  assert.deepEqual(imageIssues(r.image), []);
});

test('provider failure -> null (the post still ships)', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, text: async () => 'Exhausted balance' });
  assert.equal(await generateHeroImage(goodPost(), { env: { FAL_API_KEY: 'k' }, fetchImpl, log }), null);
  assert.equal(await generateHeroImage(goodPost(), { env: { FAL_API_KEY: 'k' }, fetchImpl: async () => { throw new Error('timeout'); }, log }), null);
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
