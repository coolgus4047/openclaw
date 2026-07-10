// Spend-limit circuit breaker (Layer 3 brake): halts further model attempts
// when the daily telemetry spend crosses the configured limit. Pure logic so
// the run loop stays thin; disabled unless OPENCLAW_SPEND_ENFORCE is set.
import type { ModelTelemetryBus } from "./model-telemetry-bus.js";

export type SpendGuardDecision = {
  blocked: boolean;
  spendToday: number;
  limitUsd: number;
  reason?: "daily_limit_reached";
};

/** Returns whether spend enforcement is enabled via environment. */
export function isSpendEnforcementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENCLAW_SPEND_ENFORCE?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on";
}

/**
 * Evaluates the daily spend brake. Blocks only when enforcement is enabled
 * AND accumulated telemetry spend has reached the daily limit. Providers with
 * flat-rate plans (no per-call costUsd) never accumulate spend, so they are
 * never blocked — the brake targets pay-per-token API usage.
 */
export function evaluateSpendGuard(params: {
  bus: ModelTelemetryBus;
  enforce?: boolean;
}): SpendGuardDecision {
  const snapshot = params.bus.snapshot();
  const limitUsd = snapshot.limits.perDayUsd;
  const spendToday = snapshot.spendToday;
  const enforce = params.enforce ?? isSpendEnforcementEnabled();
  if (!enforce || !(limitUsd > 0) || spendToday < limitUsd) {
    return { blocked: false, spendToday, limitUsd };
  }
  return { blocked: true, spendToday, limitUsd, reason: "daily_limit_reached" };
}

/** Human-readable halt message for the run loop. */
export function formatSpendGuardMessage(decision: SpendGuardDecision): string {
  return (
    `Daily spend brake tripped: accumulated model spend ` +
    `$${decision.spendToday.toFixed(2)} reached the daily limit ` +
    `$${decision.limitUsd.toFixed(2)}. Halting further attempts to bound ` +
    `paid model calls. Raise the limit or wait for the daily rollover.`
  );
}
