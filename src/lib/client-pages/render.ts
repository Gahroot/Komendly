// One client landing page as a complete HTML document. Not a React page on purpose: the root layout would add Komendly's logo,
// metadata, Meta pixel and analytics to a client's page. Every value goes through esc(); scripts get JSON with "<" escaped.
import { contrast, inkOn, videoEmbed, type ClientPage } from "./contract";

export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");

const DARK = "#111317";

export function renderClientPage(p: ClientPage, o: { preview?: boolean } = {}): string {
  const ink = inkOn(p.color);
  const onDark = contrast(p.color, DARK) >= 4.5 ? p.color : "#ffffff";
  const onLight = contrast(p.color, "#ffffff") >= 4.5 ? p.color : "#16181d";
  const video = p.videoUrl ? videoEmbed(p.videoUrl) : null;
  const btn = `<a class="btn" href="#start">${esc(p.cta)}</a>`;
  const media = video
    ? `<div class="media">${video.kind === "iframe" ? `<iframe src="${esc(video.src)}" title="${esc(`Video from ${p.name}`)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>` : `<video src="${esc(video.src)}" controls playsinline preload="metadata"></video>`}</div>`
    : p.imageUrl ? `<div class="media"><img src="${esc(p.imageUrl)}" alt=""></div>` : "";
  const tel = p.phone.replace(/[^\d+]/g, "");
  const section = (cls: string, inner: string) => `<section class="${cls}"><div class="wrap">${inner}</div></section>`;
  const parts = [
    `<header class="hero"><div class="wrap center">
${p.logoUrl ? `<img class="logo" src="${esc(p.logoUrl)}" alt="${esc(p.name)}">` : `<p class="wordmark">${esc(p.name)}</p>`}
<p class="who">${esc(p.who)}</p><h1>${esc(p.promise)}</h1>${media}${btn}
${tel ? `<p class="call">Or call <a href="tel:${esc(tel)}">${esc(p.phone)}</a></p>` : ""}
${p.intro ? `<p class="intro">${esc(p.intro)}</p>` : ""}</div></header>`,
    p.pains.length ? section("light", `<div class="split"><h2>${esc(p.painTitle || "Does this sound familiar?")}</h2><ul class="lines">${p.pains.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`) : "",
    p.steps.length ? section("tint", `<h2>How it works</h2><ol class="steps">${p.steps.map((s) => `<li><h3>${esc(s.title)}</h3>${s.detail ? `<p>${esc(s.detail)}</p>` : ""}</li>`).join("")}</ol>`) : "",
    p.includes.length ? section("light", `<div class="split"><h2>What you get</h2><ul class="ticks">${p.includes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`) : "",
    p.reviews.length ? section("tint", `<h2>What customers say</h2><div class="reviews">${p.reviews.map((r) => `<figure><blockquote>${esc(r.quote)}</blockquote><figcaption>${esc(r.name)}</figcaption></figure>`).join("")}</div>`) : "",
    p.faqs.length ? section("light", `<div class="split"><h2>Questions people ask</h2><div>${p.faqs.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("")}</div></div>`) : "",
    `<section class="hero end" id="start"><div class="wrap narrow"><h2>${esc(p.cta)}</h2>
<form id="f" novalidate><label>Your name<input name="name" autocomplete="name" required></label>
<label>Phone<input name="phone" type="tel" autocomplete="tel" required></label>
<label>Email<input name="email" type="email" autocomplete="email" required></label>
<label>Anything we should know? <span>(optional)</span><textarea name="note" rows="3"></textarea></label>
<label class="hp" aria-hidden="true">Company<input name="company" tabindex="-1" autocomplete="off"></label>
<p id="err" role="alert" hidden></p><button class="btn" id="go" type="submit" disabled>${esc(p.cta)}</button>
<p class="fine">${esc(p.name)} will use this to contact you about your request.${p.privacyUrl ? ` <a href="${esc(p.privacyUrl)}">Privacy</a>` : ""}</p></form>
<div id="ok" tabindex="-1" role="status" hidden><h3>Got it. Thank you.</h3><p>${esc(p.name)} will contact you soon.</p></div>
<noscript><p>${tel ? `Please call ${esc(p.phone)}.` : `Please contact us at <a href="${esc(p.siteUrl)}">our website</a>.`}</p></noscript></div></section>`,
    `<footer><div class="wrap">&copy; ${esc(p.name)} &middot; <a href="${esc(p.siteUrl)}">Website</a>${p.privacyUrl ? ` &middot; <a href="${esc(p.privacyUrl)}">Privacy</a>` : ""}</div></footer>`,
  ];
  const pixel = p.pixelId && !o.preview;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(`${p.promise} | ${p.name}`)}</title><meta name="description" content="${esc(p.intro.slice(0, 160))}"><meta property="og:title" content="${esc(p.promise)}"><meta property="og:site_name" content="${esc(p.name)}">${p.imageUrl ? `<meta property="og:image" content="${esc(p.imageUrl)}">` : ""}
${p.logoUrl ? `<link rel="icon" href="${esc(p.logoUrl)}">` : `<link rel="icon" href="data:,">`}
<style>:root{--c:${p.color};--ink:${ink};--on-dark:${onDark};--on-light:${onLight};--dark:${DARK};--paper:#fff;--tint:#f3f4f6;--text:#16181d;--soft:#4a4f59;--line:#d9dce2}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font:400 1.125rem/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--text);background:var(--paper)}
.wrap{max-width:68rem;margin:0 auto;padding:0 1.25rem}.narrow{max-width:36rem}.center{text-align:center}
.hero{background:var(--dark);color:#fff;padding:2rem 0 4rem}.logo{max-height:3.25rem;max-width:14rem;object-fit:contain;background:#fff;border-radius:.5rem;padding:.4rem .7rem}.wordmark{font-weight:700;font-size:1.25rem;margin:0}
.who{margin:1.75rem 0 .5rem;font-weight:700;font-size:clamp(1.1rem,3.2vw,1.5rem);color:var(--on-dark)}
h1{font-size:clamp(2.1rem,6.4vw,4rem);line-height:1.08;letter-spacing:-.025em;margin:0 auto;max-width:18ch;text-wrap:balance}h2{font-size:clamp(1.7rem,4vw,2.6rem);line-height:1.15;letter-spacing:-.02em;margin:0 0 1.5rem;text-wrap:balance}h3{font-size:1.25rem;line-height:1.3;margin:0 0 .4rem}
.media{margin:2rem auto;max-width:44rem;aspect-ratio:16/9;border-radius:1rem;overflow:hidden;background:#000}.media>*{width:100%;height:100%;border:0;display:block;object-fit:cover}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:3.5rem;padding:.75rem 2rem;border:0;border-radius:.75rem;background:var(--c);color:var(--ink);font-family:inherit;font-weight:700;font-size:1.15rem;line-height:1.2;text-decoration:none;cursor:pointer;margin-top:1.75rem}.media+.btn{margin-top:0}.btn:hover{filter:brightness(1.08)}.btn:disabled{opacity:.6;cursor:default}
a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible,#ok:focus-visible{outline:3px solid currentColor;outline-offset:3px}
.call a{color:#fff;font-weight:700}.intro{max-width:40rem;margin:1.75rem auto 0;color:#dfe2e8}
section{padding:4rem 0}.light{background:var(--paper)}.tint{background:var(--tint);color:var(--text)}
.split{display:grid;gap:1rem 3rem}@media(min-width:52rem){.split{grid-template-columns:2fr 3fr}section{padding:5.5rem 0}}
ul,ol{list-style:none;margin:0;padding:0}.lines li{padding:1rem 0;border-top:1px solid var(--line)}.lines li:last-child{border-bottom:1px solid var(--line)}
.steps{counter-reset:s;display:grid;gap:2rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}.steps li{counter-increment:s;border-top:3px solid var(--on-light);padding-top:1rem}.steps li:before{content:counter(s);display:block;font-weight:700;font-size:1.5rem;color:var(--on-light)}.steps p{margin:0;color:var(--soft)}
.ticks li{padding:.5rem 0 .5rem 2rem;position:relative}.ticks li:before{content:"\\2713";position:absolute;left:0;font-weight:700;color:var(--on-light)}
.reviews{display:grid;gap:2rem;grid-template-columns:repeat(auto-fit,minmax(17rem,1fr))}figure{margin:0}blockquote{margin:0 0 .75rem}figcaption{font-weight:700}
details{border-top:1px solid var(--line);padding:1rem 0}details:last-child{border-bottom:1px solid var(--line)}summary{font-weight:700;cursor:pointer}details p{margin:.6rem 0 0;color:var(--soft)}
label{display:block;margin-top:1rem;font-weight:600;font-size:1rem}label span{font-weight:400}input,textarea{display:block;width:100%;margin-top:.35rem;padding:.85rem 1rem;font:inherit;font-weight:400;color:#16181d;background:#fff;border:1px solid #8b909b;border-radius:.6rem}form .btn{width:100%}
.hp{position:absolute;left:-9999px}#err{color:#ffb4ab;font-weight:600;margin:1rem 0 0}.fine{font-size:.9rem;color:#c5cad3}.fine a{color:inherit}[hidden]{display:none!important}
footer{background:var(--dark);color:#c5cad3;padding:1.5rem 0;font-size:.95rem;border-top:1px solid #30343c}footer a{color:inherit}.bar{background:#ffe08a;color:#16181d;text-align:center;padding:.5rem;font-weight:600;font-size:.95rem}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}</style>
${pixel ? `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${js(p.pixelId)});fbq('track','PageView');</script>` : ""}
</head><body>${o.preview ? `<div class="bar">Preview. Only you can see this, and the form does not send.</div>` : ""}${parts.filter(Boolean).join("\n")}
<script>(function(){var f=document.getElementById('f'),b=document.getElementById('go'),e=document.getElementById('err'),k=document.getElementById('ok'),preview=${js(!!o.preview)};b.disabled=false;
function bad(t){e.textContent=t;e.hidden=false}
f.addEventListener('submit',function(ev){ev.preventDefault();e.hidden=true;if(preview)return bad('This is a preview, so the form is off.');b.disabled=true;var d={};new FormData(f).forEach(function(v,n){d[n]=v});
fetch(${js(`/api/lp/${p.slug}`)},{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)}).then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.error||'');f.hidden=true;k.hidden=false;k.focus();if(window.fbq)fbq('track','Lead')})}).catch(function(x){b.disabled=false;bad(x&&x.message&&x.message.length<200&&!/fetch|network|load/i.test(x.message)?x.message:'That did not send. Please try again.')})})})()</script></body></html>`;
}
