import { describe, expect, it } from "vitest";
import {
  buildSensitiveActionApproval,
  classifySensitiveAction,
  isSensitiveApprovalEnabled,
} from "./sensitive-action-guard.js";

const ENV_ON = { OPENCLAW_SENSITIVE_APPROVALS: "1" } as NodeJS.ProcessEnv;
const ENV_OFF = {} as NodeJS.ProcessEnv;

describe("isSensitiveApprovalEnabled", () => {
  it("is off by default", () => {
    expect(isSensitiveApprovalEnabled(ENV_OFF)).toBe(false);
    expect(isSensitiveApprovalEnabled(ENV_ON)).toBe(true);
  });
});

describe("classifySensitiveAction", () => {
  it("flags money-moving tools", () => {
    const d = classifySensitiveAction({ toolName: "create_invoice_payment" }, ENV_ON);
    expect(d.category).toBe("spend_money");
    expect(d.requireApproval).toBe(true);
  });

  it("flags destructive tools", () => {
    const d = classifySensitiveAction({ toolName: "delete_customer" }, ENV_ON);
    expect(d.category).toBe("destructive");
    expect(d.requireApproval).toBe(true);
  });

  it("flags messages to third parties but not to the owner", () => {
    const env = {
      ...ENV_ON,
      OPENCLAW_APPROVAL_OWNER_IDS: "+18045888906,18042501187",
    } as NodeJS.ProcessEnv;
    const third = classifySensitiveAction(
      { toolName: "message", toolParams: { to: "+15551234567" } },
      env,
    );
    expect(third.category).toBe("third_party_message");
    expect(third.requireApproval).toBe(true);
    const owner = classifySensitiveAction(
      { toolName: "message", toolParams: { to: "+18045888906" } },
      env,
    );
    expect(owner.category).toBe("safe");
    expect(owner.requireApproval).toBe(false);
  });

  it("flags destructive and payment shell commands, allows normal ones", () => {
    expect(
      classifySensitiveAction(
        { toolName: "bash", toolParams: { command: "rm -rf C:/apps/data" } },
        ENV_ON,
      ).category,
    ).toBe("destructive");
    expect(
      classifySensitiveAction(
        { toolName: "bash", toolParams: { command: "Remove-Item -Recurse old" } },
        ENV_ON,
      ).category,
    ).toBe("destructive");
    expect(
      classifySensitiveAction(
        { toolName: "bash", toolParams: { command: "stripe charge create --amount 100" } },
        ENV_ON,
      ).category,
    ).toBe("spend_money");
    expect(
      classifySensitiveAction(
        { toolName: "bash", toolParams: { command: "dir C:/apps" } },
        ENV_ON,
      ).category,
    ).toBe("safe");
  });

  it("treats ordinary tools as safe", () => {
    expect(classifySensitiveAction({ toolName: "web_search" }, ENV_ON).category).toBe("safe");
    expect(classifySensitiveAction({ toolName: "read" }, ENV_ON).category).toBe("safe");
  });
});

describe("buildSensitiveActionApproval", () => {
  it("returns undefined when the brake is disabled, even for sensitive tools", () => {
    expect(buildSensitiveActionApproval({ toolName: "delete_customer" }, ENV_OFF)).toBeUndefined();
  });

  it("returns undefined for safe tools when enabled", () => {
    expect(buildSensitiveActionApproval({ toolName: "web_search" }, ENV_ON)).toBeUndefined();
  });

  it("returns a hook-shaped requireApproval for sensitive tools when enabled", () => {
    const r = buildSensitiveActionApproval({ toolName: "delete_invoice" }, ENV_ON);
    expect(r?.requireApproval.severity).toBe("warning");
    expect(r?.requireApproval.id).toMatch(/^ara-sensitive-destructive-/);
    expect(r?.requireApproval.title).toBe("Destructive action");
    expect(r?.requireApproval.description).toContain("delete_invoice");
  });
});
