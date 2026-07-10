// Model telemetry bus: emits model lifecycle events (start/finish/error/failover)
// and tracks daily spend with closed error codes. Seeded early so every layer
// (routing, autonomy, approvals) can instrument itself without retrofitting.
// Consumers: Vision Claw dashboard, spend alerts, failover audits.
import { EventEmitter } from "node:events";

export type TelemetryKind =
  | "model.start"
  | "model.finish"
  | "model.error"
  | "model.failover"
  | "spend.tick"
  | "spend.alert";

/** Closed error codes — recovery and alerting must key off these, never free text. */
export type TelemetryErrorCode =
  | "TIMEOUT"
  | "RATE_LIMIT"
  | "AUTH"
  | "INVALID_THINKING_SIGNATURE"
  | "UPSTREAM_5XX"
  | "ABORTED"
  | "UNKNOWN";

export interface TelemetryEvent {
  kind: TelemetryKind;
  ts: number;
  agentId?: string;
  provider: string;
  model: string;
  latencyMs?: number;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  fellBackTo?: { provider: string; model: string };
  errorCode?: TelemetryErrorCode;
  note?: string;
}

export interface SpendLimits {
  perDayUsd: number;
  perTaskUsd?: number;
}

export interface TelemetrySnapshot {
  events: TelemetryEvent[];
  spendToday: number;
  limits: SpendLimits;
}

const DEFAULT_MAX_BUFFER = 2000;
const DEFAULT_LIMITS: SpendLimits = { perDayUsd: 8 };

/** Maps unknown errors to closed telemetry error codes. */
export function toTelemetryErrorCode(err: unknown): TelemetryErrorCode {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (msg.includes("abort")) {
    return "ABORTED";
  }
  if (msg.includes("timeout") || msg.includes("etimedout") || msg.includes("timed out")) {
    return "TIMEOUT";
  }
  if (msg.includes("429") || (msg.includes("rate") && msg.includes("limit"))) {
    return "RATE_LIMIT";
  }
  if (msg.includes("signature") || msg.includes("thinking")) {
    return "INVALID_THINKING_SIGNATURE";
  }
  if (msg.includes("401") || msg.includes("unauthorized") || msg.includes("forbidden")) {
    return "AUTH";
  }
  if (/\b5\d\d\b/.test(msg) || msg.includes("bad gateway") || msg.includes("upstream")) {
    return "UPSTREAM_5XX";
  }
  return "UNKNOWN";
}

function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Central telemetry bus. Create one per gateway and share it. */
export class ModelTelemetryBus extends EventEmitter {
  private buffer: TelemetryEvent[] = [];
  private readonly maxBuffer: number;
  private spendToday = 0;
  private currentDay = dayKey();
  private readonly limits: SpendLimits;
  private alerted = false;

  constructor(opts?: { maxBuffer?: number; limits?: SpendLimits }) {
    super();
    this.maxBuffer = opts?.maxBuffer ?? DEFAULT_MAX_BUFFER;
    this.limits = opts?.limits ?? DEFAULT_LIMITS;
  }

  /** Single entry point for emitting any telemetry event. */
  emitEvent(ev: Omit<TelemetryEvent, "ts">, now = Date.now()): TelemetryEvent {
    const full: TelemetryEvent = { ...ev, ts: now };
    const today = dayKey(new Date(now));
    if (today !== this.currentDay) {
      this.currentDay = today;
      this.spendToday = 0;
      this.alerted = false;
    }
    if (typeof full.costUsd === "number" && full.kind !== "spend.tick" && full.kind !== "spend.alert") {
      this.spendToday += full.costUsd;
      this.push({ ...full, kind: "spend.tick", costUsd: this.spendToday });
      this.maybeAlert(full, now);
    }
    this.push(full);
    return full;
  }

  /** Wraps a model call and emits start/finish/error automatically. */
  async track<T>(
    meta: { agentId?: string; provider: string; model: string },
    fn: () => Promise<{ result: T; tokensIn?: number; tokensOut?: number; costUsd?: number }>,
  ): Promise<T> {
    const started = Date.now();
    this.emitEvent({ kind: "model.start", ...meta }, started);
    try {
      const { result, tokensIn, tokensOut, costUsd } = await fn();
      this.emitEvent(
        { kind: "model.finish", ...meta, latencyMs: Date.now() - started, tokensIn, tokensOut, costUsd },
      );
      return result;
    } catch (err: unknown) {
      this.emitEvent({
        kind: "model.error",
        ...meta,
        latencyMs: Date.now() - started,
        errorCode: toTelemetryErrorCode(err),
      });
      throw err;
    }
  }

  /** Records a failover already decided by the routing layer. */
  recordFailover(
    from: { provider: string; model: string; agentId?: string },
    to: { provider: string; model: string },
  ): TelemetryEvent {
    return this.emitEvent({
      kind: "model.failover",
      provider: from.provider,
      model: from.model,
      agentId: from.agentId,
      fellBackTo: to,
    });
  }

  /** Snapshot for dashboard hydration. */
  snapshot(): TelemetrySnapshot {
    return { events: [...this.buffer], spendToday: this.spendToday, limits: { ...this.limits } };
  }

  /** Subscribes to live events; returns an unsubscribe function. */
  onEvent(listener: (ev: TelemetryEvent) => void): () => void {
    this.on("event", listener);
    return () => {
      this.off("event", listener);
    };
  }

  private push(ev: TelemetryEvent): void {
    this.buffer.push(ev);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.shift();
    }
    this.emit("event", ev);
  }

  private maybeAlert(src: TelemetryEvent, now: number): void {
    if (this.alerted || this.spendToday < this.limits.perDayUsd) {
      return;
    }
    this.alerted = true;
    this.push({
      kind: "spend.alert",
      ts: now,
      provider: src.provider,
      model: src.model,
      costUsd: this.spendToday,
      note: `daily spend limit of $${this.limits.perDayUsd.toFixed(2)} reached`,
    });
  }
}
