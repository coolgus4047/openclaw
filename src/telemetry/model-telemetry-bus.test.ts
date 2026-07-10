import { describe, expect, it } from "vitest";
import { ModelTelemetryBus, toTelemetryErrorCode } from "./model-telemetry-bus.js";

const META = { agentId: "main", provider: "anthropic", model: "claude-sonnet-4-6" };

describe("toTelemetryErrorCode", () => {
  it("maps timeouts, rate limits, auth, and thinking-signature errors to closed codes", () => {
    expect(toTelemetryErrorCode(new Error("LLM request timed out."))).toBe("TIMEOUT");
    expect(toTelemetryErrorCode(new Error("429 too many requests"))).toBe("RATE_LIMIT");
    expect(toTelemetryErrorCode(new Error("401 Unauthorized"))).toBe("AUTH");
    expect(toTelemetryErrorCode(new Error("invalid thinking signature on replay"))).toBe(
      "INVALID_THINKING_SIGNATURE",
    );
    expect(toTelemetryErrorCode(new Error("This operation was aborted"))).toBe("ABORTED");
    expect(toTelemetryErrorCode(new Error("502 Bad Gateway"))).toBe("UPSTREAM_5XX");
    expect(toTelemetryErrorCode(new Error("something odd"))).toBe("UNKNOWN");
  });
});

describe("ModelTelemetryBus", () => {
  it("tracks a successful call with start and finish events", async () => {
    const bus = new ModelTelemetryBus();
    const seen: string[] = [];
    bus.onEvent((ev) => seen.push(ev.kind));
    const result = await bus.track(META, async () => ({ result: 42, tokensOut: 100, costUsd: 0.01 }));
    expect(result).toBe(42);
    expect(seen).toContain("model.start");
    expect(seen).toContain("model.finish");
    const finish = bus.snapshot().events.find((e) => e.kind === "model.finish");
    expect(finish?.tokensOut).toBe(100);
    expect(finish?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("emits model.error with a closed code and rethrows", async () => {
    const bus = new ModelTelemetryBus();
    await expect(
      bus.track(META, async () => {
        throw new Error("request timed out");
      }),
    ).rejects.toThrow("request timed out");
    const err = bus.snapshot().events.find((e) => e.kind === "model.error");
    expect(err?.errorCode).toBe("TIMEOUT");
  });

  it("accumulates daily spend and fires spend.alert once at the limit", () => {
    const bus = new ModelTelemetryBus({ limits: { perDayUsd: 1 } });
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 0.6 });
    expect(bus.snapshot().events.some((e) => e.kind === "spend.alert")).toBe(false);
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 0.6 });
    const alerts = bus.snapshot().events.filter((e) => e.kind === "spend.alert");
    expect(alerts).toHaveLength(1);
    expect(bus.snapshot().spendToday).toBeCloseTo(1.2);
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 0.1 });
    expect(bus.snapshot().events.filter((e) => e.kind === "spend.alert")).toHaveLength(1);
  });

  it("resets the spend counter on day rollover", () => {
    const bus = new ModelTelemetryBus({ limits: { perDayUsd: 5 } });
    const day1 = new Date("2026-07-09T12:00:00Z").getTime();
    const day2 = new Date("2026-07-10T12:00:00Z").getTime();
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 3 }, day1);
    expect(bus.snapshot().spendToday).toBe(3);
    bus.emitEvent({ kind: "model.finish", ...META, costUsd: 1 }, day2);
    expect(bus.snapshot().spendToday).toBe(1);
  });

  it("records failovers with source and destination", () => {
    const bus = new ModelTelemetryBus();
    bus.recordFailover(
      { provider: "xai", model: "grok-4.3", agentId: "main" },
      { provider: "deepseek", model: "deepseek-v4-flash" },
    );
    const ev = bus.snapshot().events.find((e) => e.kind === "model.failover");
    expect(ev?.model).toBe("grok-4.3");
    expect(ev?.fellBackTo?.model).toBe("deepseek-v4-flash");
  });

  it("caps the buffer and unsubscribes listeners cleanly", () => {
    const bus = new ModelTelemetryBus({ maxBuffer: 5 });
    let count = 0;
    const off = bus.onEvent(() => {
      count += 1;
    });
    for (let i = 0; i < 10; i += 1) {
      bus.emitEvent({ kind: "model.start", ...META });
    }
    expect(bus.snapshot().events).toHaveLength(5);
    off();
    bus.emitEvent({ kind: "model.start", ...META });
    expect(count).toBe(10);
  });
});
