// Sensitive-action guard (Layer 3 approval brake): classifies tool calls into
// the plan's sensitive categories and asks the runtime to require explicit
// user approval before executing them. Pure logic; opt-in via
// OPENCLAW_SENSITIVE_APPROVALS so default behavior is unchanged.
export type SensitiveActionCategory =
  | "spend_money"
  | "third_party_message"
  | "destructive"
  | "safe";

export type SensitiveActionDecision = {
  category: SensitiveActionCategory;
  requireApproval: boolean;
  title?: string;
  description?: string;
};

/** Returns whether the sensitive-action approval brake is enabled. */
export function isSensitiveApprovalEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENCLAW_SENSITIVE_APPROVALS?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on";
}

const SPEND_TOOL_RE =
  /(payment|purchase|checkout|charge|invoice.*pay|pay.*invoice|transfer|billing|subscribe)/i;
const MESSAGE_TOOL_RE = /^(message|sms|send_message|whatsapp_send|email_send|send_email|mail_send)$/i;
const DESTRUCTIVE_TOOL_RE = /(delete|remove|destroy|drop|purge|wipe)/i;
const DESTRUCTIVE_BASH_RE =
  /\b(rm\s+(-\w*\s+)*|rmdir|del\s+\/|rd\s+\/s|remove-item|format\s+\w:|drop\s+(table|database)|truncate\s+table|git\s+push\s+--force|git\s+reset\s+--hard)\b/i;
const SPEND_BASH_RE = /\b(stripe|clover|paypal)\b.*\b(charge|payment|refund|capture)\b/i;

function extractOwnerAllowlist(env: NodeJS.ProcessEnv): string[] {
  return (env.OPENCLAW_APPROVAL_OWNER_IDS ?? "")
    .split(",")
    .map((s) => s.trim().replace(/^\+/, ""))
    .filter(Boolean);
}

/**
 * Classifies one tool call. Owner-directed messages (targets in
 * OPENCLAW_APPROVAL_OWNER_IDS) are safe: telling the owner is never gated,
 * only messages to third parties are.
 */
export function classifySensitiveAction(
  params: {
    toolName: string;
    toolParams?: Record<string, unknown>;
  },
  env: NodeJS.ProcessEnv = process.env,
): SensitiveActionDecision {
  const name = params.toolName ?? "";
  const p = params.toolParams ?? {};

  if (DESTRUCTIVE_TOOL_RE.test(name)) {
    return {
      category: "destructive",
      requireApproval: true,
      title: "Destructive action",
      description: `Tool "${name}" can permanently remove data. Approve to continue.`,
    };
  }

  if (SPEND_TOOL_RE.test(name)) {
    return {
      category: "spend_money",
      requireApproval: true,
      title: "Money movement",
      description: `Tool "${name}" can move money. Approve to continue.`,
    };
  }

  if (MESSAGE_TOOL_RE.test(name)) {
    const target = String(p.to ?? p.target ?? p.recipient ?? p.phone ?? "").replace(/^\+/, "");
    const owners = extractOwnerAllowlist(env);
    const isOwner = target !== "" && owners.some((o) => target.includes(o) || o.includes(target));
    if (!isOwner) {
      return {
        category: "third_party_message",
        requireApproval: true,
        title: "Message to a third party",
        description: `Tool "${name}" would send a message to "${target || "unknown target"}". Approve to continue.`,
      };
    }
    return { category: "safe", requireApproval: false };
  }

  if (/^(bash|exec|shell|run_command)$/i.test(name)) {
    const cmd = String(p.command ?? p.cmd ?? p.script ?? "");
    if (DESTRUCTIVE_BASH_RE.test(cmd)) {
      return {
        category: "destructive",
        requireApproval: true,
        title: "Destructive command",
        description: `Shell command looks destructive: "${cmd.slice(0, 120)}". Approve to continue.`,
      };
    }
    if (SPEND_BASH_RE.test(cmd)) {
      return {
        category: "spend_money",
        requireApproval: true,
        title: "Money movement (shell)",
        description: `Shell command touches a payment provider: "${cmd.slice(0, 120)}". Approve to continue.`,
      };
    }
  }

  return { category: "safe", requireApproval: false };
}

/**
 * Builds the before_tool_call hook-shaped result for the runner funnel.
 * Returns undefined for safe actions or when the brake is disabled.
 */
export function buildSensitiveActionApproval(
  params: { toolName: string; toolParams?: Record<string, unknown> },
  env: NodeJS.ProcessEnv = process.env,
):
  | {
      requireApproval: {
        id: string;
        title: string;
        description: string;
        severity: "warning";
      };
    }
  | undefined {
  if (!isSensitiveApprovalEnabled(env)) {
    return undefined;
  }
  const decision = classifySensitiveAction(params, env);
  if (!decision.requireApproval) {
    return undefined;
  }
  return {
    requireApproval: {
      id: `ara-sensitive-${decision.category}-${Date.now().toString(36)}`,
      title: decision.title ?? "Sensitive action",
      description: decision.description ?? `Tool "${params.toolName}" requires approval.`,
      severity: "warning",
    },
  };
}
