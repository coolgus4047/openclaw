import { afterEach, describe, expect, it } from "vitest";
import { ModelTelemetryBus, setModelTelemetryBusForTest } from "../telemetry/index.js";
import { logModelFallbackDecision } from "./model-fallback-observation.js";

describe("model fallback telemetry wiring", () => {
  afterEach(() => {
    setModelTelemetryBusForTest(undefined);
  });

  it("emits model.failover with the next candidate on candidate_failed", () => {
    const bus = new ModelTelemetryBus();
    setModelTelemetryBusForTest(bus);
    logModelFallbackDecision({
      decision: "candidate_failed",
      requestedProvider: "xai",
      requestedModel: "grok-4.3",
      candidate: { provider: "xai", model: "grok-4.3" },
      nextCandidate: { provider: "deepseek", model: "deepseek-v4-flash" },
      reason: "timeout",
    });
    const ev = bus.snapshot().events.find((e) => e.kind === "model.failover");
    expect(ev?.provider).toBe("xai");
    expect(ev?.model).toBe("grok-4.3");
    expect(ev?.fellBackTo).toEqual({ provider: "deepseek", model: "deepseek-v4-flash" });
  });

  it("emits a chain-exhausted failover (next=none) when no candidate remains", () => {
    const bus = new ModelTelemetryBus();
    setModelTelemetryBusForTest(bus);
    logModelFallbackDecision({
      decision: "candidate_failed",
      requestedProvider: "xai",
      requestedModel: "grok-4.3",
      candidate: { provider: "deepseek", model: "deepseek-v4-flash" },
      reason: "timeout",
    });
    const ev = bus.snapshot().events.find((e) => e.kind === "model.failover");
    expect(ev?.fellBackTo).toEqual({ provider: "none", model: "none" });
  });

  it("does not emit failover telemetry on candidate_succeeded", () => {
    const bus = new ModelTelemetryBus();
    setModelTelemetryBusForTest(bus);
    logModelFallbackDecision({
      decision: "candidate_succeeded",
      requestedProvider: "anthropic",
      requestedModel: "claude-opus-4-8",
      candidate: { provider: "anthropic", model: "claude-opus-4-8" },
      previousAttempts: [
        { provider: "xai", model: "grok-4.3", error: "request timed out", reason: "timeout" },
      ],
    });
    expect(bus.snapshot().events.some((e) => e.kind === "model.failover")).toBe(false);
  });
});
