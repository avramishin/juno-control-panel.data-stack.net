export const EXCHANGE_ENVIRONMENTS = [
  { id: "dev", label: "DEV Server", url: "https://vakotrade.cryptosrvc-dev.com/graphql" },
  { id: "nexus_live", label: "NEXUS LIVE", url: "https://vakotrade-nexus.cryptosrvc.com/graphql" },
  { id: "nexus_uat", label: "NEXUS UAT", url: "https://vakotrade-nexus-uat.cryptosrvc.com/graphql" },
  { id: "demo_uat", label: "DEMO UAT", url: "https://vakotrade-demo-uat.cryptosrvc.com/graphql" },
  { id: "demo_live", label: "DEMO LIVE", url: "https://vakotrade-demo.cryptosrvc.com/graphql" },
] as const;

export type ExchangeEnvironment = typeof EXCHANGE_ENVIRONMENTS[number]["id"];

/** Publishes the identifiers and labels needed by the two configuration forms. */
export function exchangeEnvironmentChoices() {
  /** Exposes only the fields used in the selector. */
  return EXCHANGE_ENVIRONMENTS.map(({ id, label }) => ({ id, label }));
}

/** Recognizes existing connections saved with a preset endpoint. */
export function exchangeEnvironmentForUrl(url: string): ExchangeEnvironment | null {
  /** Matches the whole endpoint, including its path. */
  return EXCHANGE_ENVIRONMENTS.find((environment) => environment.url === url)?.id ?? null;
}
