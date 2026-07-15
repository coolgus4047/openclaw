// ara-fork(P2): opt-in emergency model fallback chain for billing/quota failures.
//
// When every candidate in the configured fallback chain has failed and at least
// one failure was classified as `billing` (402/403/insufficient_quota — a dead
// provider, not a transient blip), the run loop retries once across this
// operator-provided chain instead of killing the run. Deliberately opt-in via
// OPENCLAW_BILLING_FALLBACKS so default behavior (and the upstream test suite)
// is unchanged. See FIXES-PARA-CLAUDE.md P2.

export const BILLING_EMERGENCY_FALLBACKS_ENV = "OPENCLAW_BILLING_FALLBACKS";

/**
 * Chain used when the env var opts in with "1"/"on"/"default". Ordered cheap
 * first and ending on Claude: the operator rule for this fork is that runs
 * degrade toward Claude as the terminal backstop, never away from it.
 */
export const DEFAULT_BILLING_EMERGENCY_CHAIN: readonly string[] = [
  "deepseek/deepseek-v4-flash",
  "anthropic/claude-sonnet-4-6",
  "anthropic/claude-opus-4-8",
];

const DISABLED_VALUES = new Set(["0", "off", "false", "none", "disabled", "no"]);
const DEFAULT_CHAIN_VALUES = new Set(["1", "on", "true", "default", "yes"]);

/**
 * Parses OPENCLAW_BILLING_FALLBACKS into an ordered list of model refs.
 * Empty array means the feature is off (unset, blank, or an explicit
 * disable value). "1"/"default" selects DEFAULT_BILLING_EMERGENCY_CHAIN;
 * anything else is treated as a comma-separated list of provider/model refs.
 */
export function resolveBillingEmergencyFallbacks(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const raw = env[BILLING_EMERGENCY_FALLBACKS_ENV]?.trim();
  if (!raw) {
    return [];
  }
  const lowered = raw.toLowerCase();
  if (DISABLED_VALUES.has(lowered)) {
    return [];
  }
  if (DEFAULT_CHAIN_VALUES.has(lowered)) {
    return [...DEFAULT_BILLING_EMERGENCY_CHAIN];
  }
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Splits a "provider/model" ref at the first slash only — model ids may
 * themselves contain slashes (e.g. openrouter/vendor/model).
 */
export function splitEmergencyModelRef(
  ref: string,
): { provider: string; model: string } | null {
  const separator = ref.indexOf("/");
  if (separator <= 0 || separator >= ref.length - 1) {
    return null;
  }
  return {
    provider: ref.slice(0, separator).trim(),
    model: ref.slice(separator + 1).trim(),
  };
}
