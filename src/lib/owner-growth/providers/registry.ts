// The one provider registry. Coverage (/ads/growth "Where Ozzy is listening"), the summary's "is a payment source
// connected" check and the ingest code all read adapters from here. Add a tool = add an adapter file + one line below.
import type { Capability, ChannelCoverage, ConnectionStatus, ProviderAdapter, ProviderId } from "./contract";
import { calcomAdapter } from "./calcom";
import { jobberAdapter, metaLeadAdapter, stripeAdapter, webFormAdapter } from "./existing";
import { quickbooksAdapter } from "./quickbooks";

/** Card order: inquiry sources first, then booking, then money. */
export const PROVIDERS: readonly ProviderAdapter[] = [webFormAdapter, metaLeadAdapter, jobberAdapter, stripeAdapter, calcomAdapter, quickbooksAdapter];
const BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));

export function getProvider(id: ProviderId): ProviderAdapter {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`unknown provider ${id}`);
  return p;
}
export const providersWith = (c: Capability) => PROVIDERS.filter((p) => p.capabilities.includes(c)).map((p) => p.id);
export const covers = (id: string, c: Capability) => Boolean(BY_ID.get(id as ProviderId)?.capabilities.includes(c));

/** One coverage row per provider given a status (providers left out are not shown). */
export function coverageRows(statuses: Partial<Record<ProviderId, ConnectionStatus>>, now: number): ChannelCoverage[] {
  return PROVIDERS.filter((p) => statuses[p.id]).map((p) => ({ key: p.id, label: p.label, gives: p.gives, covers: [...p.capabilities], ...p.coverage(statuses[p.id]!, now) }));
}
