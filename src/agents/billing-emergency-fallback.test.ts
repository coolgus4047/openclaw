// ara-fork(P2): billing emergency fallback chain — env parsing and run-loop behavior.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import {
  BILLING_EMERGENCY_FALLBACKS_ENV,
  DEFAULT_BILLING_EMERGENCY_CHAIN,
  resolveBillingEmergencyFallbacks,
  splitEmergencyModelRef,
} from "./billing-emergency-fallback.js";
import { FailoverError } from "./failover-error.js";
import { runWithModelFallback } from "./model-fallback.js";

describe("resolveBillingEmergencyFallbacks", () => {
  it("returns empty when unset or blank", () => {
    expect(resolveBillingEmergencyFallbacks({})).toStrictEqual([]);
    expect(resolveBillingEmergencyFallbacks({ [BILLING_EMERGENCY_FALLBACKS_ENV]: "" })).toStrictEqual(
      [],
    );
    expect(
      resolveBillingEmergencyFallbacks({ [BILLING_EMERGENCY_FALLBACKS_ENV]: "   " }),
    ).toStrictEqual([]);
  });

  it("returns empty for explicit disable values", () => {
    for (const value of ["0", "off", "false", "none", "disabled", "no", "OFF"]) {
      expect(
        resolveBillingEmergencyFallbacks({ [BILLING_EMERGENCY_FALLBACKS_ENV]: value }),
      ).toStrictEqual([]);
    }
  });

  it("returns the default chain for enable values", () => {
    for (const value of ["1", "on", "true", "default", "yes"]) {
      expect(
        resolveBillingEmergencyFallbacks({ [BILLING_EMERGENCY_FALLBACKS_ENV]: value }),
      ).toEqual([...DEFAULT_BILLING_EMERGENCY_CHAIN]);
    }
  });

  it("parses a comma-separated custom chain, trimming entries", () => {
    expect(
      resolveBillingEmergencyFallbacks({
        [BILLING_EMERGENCY_FALLBACKS_ENV]:
          " deepseek/deepseek-v4-flash , anthropic/claude-sonnet-4-6 ,, ",
      }),
    ).toEqual(["deepseek/deepseek-v4-flash", "anthropic/claude-sonnet-4-6"]);
  });
});

describe("splitEmergencyModelRef", () => {
  it("splits at the first slash only", () => {
    expect(splitEmergencyModelRef("deepseek/deepseek-v4-flash")).toEqual({
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });
    expect(splitEmergencyModelRef("openrouter/nvidia/nemotron-3-super")).toEqual({
      provider: "openrouter",
      model: "nvidia/nemotron-3-super",
    });
    // Local ollama-style refs keep the tag after the colon intact.
    expect(splitEmergencyModelRef("bogota/qwen2.5:7b")).toEqual({
      provider: "bogota",
      model: "qwen2.5:7b",
    });
  });

  it("rejects refs without a usable provider/model split", () => {
    expect(splitEmergencyModelRef("no-slash")).toBeNull();
    expect(splitEmergencyModelRef("/model-only")).toBeNull();
    expect(splitEmergencyModelRef("provider/")).toBeNull();
  });
});

describe("runWithModelFallback billing emergency chain", () => {
  const cfg: OpenClawConfig = {
    agents: { defaults: { model: { primary: "openai/gpt-5.5" } } },
  };
  const billingError = () =>
    new FailoverError("insufficient_quota: your account ran out of credit", {
      reason: "billing",
      provider: "openai",
      model: "gpt-5.5",
      status: 402,
    });
  let savedEnv: string | undefined;

  beforeEach(() => {
    savedEnv = process.env[BILLING_EMERGENCY_FALLBACKS_ENV];
  });

  afterEach(() => {
    if (savedEnv === undefined) {
      delete process.env[BILLING_EMERGENCY_FALLBACKS_ENV];
    } else {
      process.env[BILLING_EMERGENCY_FALLBACKS_ENV] = savedEnv;
    }
  });

  it("rethrows billing failures when the emergency chain is not enabled", async () => {
    delete process.env[BILLING_EMERGENCY_FALLBACKS_ENV];
    const run = vi.fn().mockRejectedValue(billingError());

    await expect(
      runWithModelFallback({
        cfg,
        provider: "openai",
        model: "gpt-5.5",
        run,
        skipAuthProfileRuntime: true,
      }),
    ).rejects.toThrow(/insufficient_quota/);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("degrades to the emergency chain when the primary dies on billing", async () => {
    process.env[BILLING_EMERGENCY_FALLBACKS_ENV] =
      "deepseek/deepseek-v4-flash,anthropic/claude-sonnet-4-6";
    const run = vi.fn((provider: string) => {
      if (provider === "openai") {
        return Promise.reject(billingError());
      }
      return Promise.resolve(`ok:${provider}`);
    });

    const result = await runWithModelFallback({
      cfg,
      provider: "openai",
      model: "gpt-5.5",
      run,
      skipAuthProfileRuntime: true,
    });

    expect(result.outcome).toBe("completed");
    expect(result.provider).toBe("deepseek");
    expect(result.model).toBe("deepseek-v4-flash");
    // Primary fails, retry re-attempts the primary once (fast billing failure),
    // then the first emergency candidate succeeds.
    expect(run.mock.calls.map((call) => call[0])).toEqual(["openai", "openai", "deepseek"]);
  });

  it("does not engage the emergency chain for non-billing failures", async () => {
    process.env[BILLING_EMERGENCY_FALLBACKS_ENV] = "deepseek/deepseek-v4-flash";
    const run = vi.fn().mockRejectedValue(
      new FailoverError("model responded with malformed output", {
        reason: "format",
        provider: "openai",
        model: "gpt-5.5",
        status: 502,
      }),
    );

    await expect(
      runWithModelFallback({
        cfg,
        provider: "openai",
        model: "gpt-5.5",
        run,
        skipAuthProfileRuntime: true,
      }),
    ).rejects.toThrow(/malformed output/);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("skips emergency refs that already failed in the configured chain", async () => {
    process.env[BILLING_EMERGENCY_FALLBACKS_ENV] =
      "openai/gpt-5.5,anthropic/claude-sonnet-4-6";
    const run = vi.fn((provider: string) => {
      if (provider === "openai") {
        return Promise.reject(billingError());
      }
      return Promise.resolve(`ok:${provider}`);
    });

    const result = await runWithModelFallback({
      cfg,
      provider: "openai",
      model: "gpt-5.5",
      run,
      skipAuthProfileRuntime: true,
    });

    expect(result.outcome).toBe("completed");
    expect(result.provider).toBe("anthropic");
    // The dead primary is excluded from the emergency refs (it is only
    // re-attempted as the retry chain head), so anthropic is the only
    // emergency fallback candidate.
    expect(run.mock.calls.map((call) => call[0])).toEqual(["openai", "openai", "anthropic"]);
  });
});
