---
name: skill-acquisition
description: "Learn new capabilities on demand: when a task needs a missing capability, search installed skills and the MCP registry, propose the best option, test it in the sandbox, and integrate it only after explicit user approval."
metadata:
  {
    "openclaw":
      {
        "emoji": "🧠",
        "os": ["darwin", "linux", "win32"],
      },
  }
---

# Skill Acquisition — learn missing capabilities safely

This skill turns "I can't do X yet" into an installed, verified capability —
with hard safety brakes. It is the Layer-2 mechanism of the Ara plan.

## When to activate

Activate when the current task requires a capability the agent team does NOT
have yet. Typical signals:

- The user asks to book / schedule / purchase on a site with no matching tool.
- The user asks to call, SMS, or post on a channel that is not connected.
- A tool returns "capability not available".

## Flow (5 steps, with brakes)

1. **Analyze the need.** Describe the missing capability in one sentence with
   its inputs/outputs (e.g. "book a table → needs date, party size,
   restaurant → returns confirmation").

2. **Search before building.** In order:
   - Check the skills already installed (`openclaw skills list`).
   - Search the MCP registry for an official connector (always preferred over
     browser automation).
   - Only if nothing exists, consider proposing a new skill.

3. **Propose and request approval.** Present to the user: what would be
   installed, where it comes from, and which permissions it needs.
   **Never install without an explicit OK.**

4. **Test in safe mode.** Run the new capability inside the Docker sandbox
   used for non-main sessions, with test data only — no money spent, nothing
   sent to third parties, nothing deleted. It must pass the security scan
   hook before being enabled.

5. **Integrate and record.** If the test passes: install, record the new
   capability in shared team memory, and notify the user. If it fails:
   report why and do NOT integrate.

## Safety rules (non-negotiable)

- Never install third-party skills/MCP servers without user approval.
- Never spend money, message third parties, or delete data during testing.
- Any capability that handles credentials must use the isolated credential
  store (`~/.openclaw/credentials/`) — never read secrets in plain text.
- Record every installation (and rejection) in the audit log, and emit
  telemetry events so the live dashboard shows "skill installed / rejected".

## Expected output

A short report: capability detected, source chosen (existing skill / MCP /
new), test result (pass/fail), and final state (installed / rejected).
