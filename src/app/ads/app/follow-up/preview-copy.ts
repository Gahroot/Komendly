import type { PreviewScenario, PreviewState } from "@/lib/follow-up/preview";

type Kind = NonNullable<PreviewState["rule"]>["kind"];
export type Draft = { url: string; offer: string; message: string; kind: Kind; delayHours: string };
export const templates = {
  conversion: { title: "Checkout follow-up", delay: "24", audience: "A shopper who leaves checkout and can be contacted", trigger: "Shopper leaves checkout", stop: "They pay, reply, or opt out" },
  repeat_sale: { title: "Refill reminder", delay: "720", audience: "An opted-in customer who is due to reorder", trigger: "Customer buys this product", stop: "They reorder, reply, or opt out" },
} as const;

export function productFromUrl(raw: string) {
  const value = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (!url.hostname.includes(".") || url.username || url.password || value.length > 1024) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    const slug = (parts.at(-1) ?? "").replace(/\.(html?|aspx?)$/i, "");
    const name = decodeURIComponent(slug).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    url.hash = "";
    return { url: url.href, name: name ? name[0].toUpperCase() + name.slice(1) : "Your product" };
  } catch { return null; }
}

export function draftMessage(kind: Kind, offer: string, url: string) {
  const copy = kind === "conversion" ? `Still interested in ${offer}? You can pick up where you left off:` : `Running low on ${offer}? You can order a refill here:`;
  return url.length + copy.length + 1 <= 600 ? `${copy}\n${url}` : copy;
}

export function delayLabel(hours: string | number) {
  const n = Number(hours);
  return n % 24 === 0 ? `${n / 24} ${n === 24 ? "day" : "days"}` : `${n} ${n === 1 ? "hour" : "hours"}`;
}

export const tests: Record<PreviewScenario, { title: string; detail: string; result: string }> = {
  empty: { title: "Nothing to follow up on", detail: "See what happens when nobody qualifies for a follow-up.", result: "Nothing to follow up on" },
  eligible: { title: "Someone qualifies", detail: "See when an eligible follow-up would be due.", result: "Follow-up would be scheduled" },
  paid: { title: "Payment received", detail: "Simulate a shopper paying before the follow-up.", result: "Follow-up stopped after payment" },
  opt_out: { title: "Opt-out received", detail: "Simulate a shopper withdrawing permission.", result: "Follow-up stopped after opt-out" },
  background: { title: "Background test", detail: "Check that the test can run while you’re signed out.", result: "Background test completed" },
  shopify_payment: { title: "Shopify test payment", detail: "Check the test store’s paid order. This runs in the background.", result: "Shopify test payment checked" },
};
