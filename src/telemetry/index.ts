// Shared gateway-wide telemetry bus instance. Import from here so every
// subsystem (fallback observation, agent runners, dashboards) sees the same
// event stream without threading the bus through constructors.
import { ModelTelemetryBus } from "./model-telemetry-bus.js";

export type {
  SpendLimits,
  TelemetryErrorCode,
  TelemetryEvent,
  TelemetryKind,
  TelemetrySnapshot,
} from "./model-telemetry-bus.js";
export { ModelTelemetryBus, toTelemetryErrorCode } from "./model-telemetry-bus.js";

let sharedBus: ModelTelemetryBus | undefined;

/** Returns the process-wide telemetry bus, creating it on first use. */
export function getModelTelemetryBus(): ModelTelemetryBus {
  sharedBus ??= new ModelTelemetryBus();
  return sharedBus;
}

/** Replaces the shared bus (tests only). Returns the previous instance. */
export function setModelTelemetryBusForTest(
  bus: ModelTelemetryBus | undefined,
): ModelTelemetryBus | undefined {
  const previous = sharedBus;
  sharedBus = bus;
  return previous;
}
