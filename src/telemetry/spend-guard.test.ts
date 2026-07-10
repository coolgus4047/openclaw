import { describe, expect, it } from "vitest";
import { ModelTelemetryBus } from "./model-telemetry-bus.js";
import {
  evaluateSpendGuard,
  formatSpendGuardMessage,
  isSpendEnforcementEnabled,
} from "./spend-guard.js";

const META = { provider: "deepseek", model: "deepseek-v4-flash" };

describe("isSpendEnforcementEnabled", () => {
  it("is off by default and on for 1/true/on", () => {
    expect(isSpendEnforcementEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isSpendEnforcementEnabled({ OPENCLAW_SPEND_ENFORCE: "0" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isSpendEnforcementEnabled({ OPENCLAW_SPEND_ENFORCE: "1" } as NodeJS.ProcessEnv)).toBe(true);
    expect(isSpendEnforcementEnabled({ OPENCLAW_SPEND_ENFORCE: "true" } as NodeJS.ProcessEnv)).toBe(true);
    expect(isSpendEnforcementEnabled({ OPENCLAW_SPEND_ENFORCE: "ON" } as NodeJS.ProcessEnv)).toBe(true);
  });
});

describe("evaluateSpendGuard", () => {
  it("never blocks when enforcement is off, even over the limit", () => {
    const bus = new ModelTelemetryBus({ limits: { perDayUsd: 1 } });
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 5 });
    const d = evaluateSpendGuard({ bus, enforce: false });
    expect(d.blocked).toBe(false);
    expect(d.spendToday).toBe(5);
  });

  it("does not block under the limit with enforcement on", () => {
    const bus = new ModelTelemetryBus({ limits: { perDayUsd: 8 } });
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 2 });
    expect(evaluateSpendGuard({ bus, enforce: true }).blocked).toBe(false);
  });

  it("blocks at the limit with enforcement on and reports the reason", () => {
    const bus = new ModelTelemetryBus({ limits: { perDayUsd: 1 } });
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 1.5 });
    const d = evaluateSpendGuard({ bus, enforce: true });
    expect(d.blocked).toBe(true);
    expect(d.reason).toBe("daily_limit_reached");
    expect(formatSpendGuardMessage(d)).toContain("$1.50");
    expect(formatSpendGuardMessage(d)).toContain("$1.00");
  });

  it("flat-rate usage (no costUsd) never accumulates spend, so never blocks", () => {
    const bus = new ModelTelemetryBus({ limits: { perDayUsd: 1 } });
    bus.emitEvent({ kind: "model.finish", provider: "anthropic", model: "claude-opus-4-8", tokensOut: 99999 });
    expect(evaluateSpendGuard({ bus, enforce: true }).blocked).toBe(false);
  });
});
