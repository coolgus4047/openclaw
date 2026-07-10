---
name: reservation-orchestrator
description: "End-to-end booking coordinator: search availability (web/browser), propose options to the owner, get explicit approval for anything involving money or third parties, execute the booking, then confirm and record the result. Use for restaurant/hotel/appointment/service reservations and insurance appointment scheduling."
metadata:
  {
    "openclaw":
      {
        "emoji": "📅",
        "os": ["darwin", "linux", "win32"],
      },
  }
---

# Reservation Orchestrator — bookings end to end, with brakes

Coordinates a complete reservation loop: **search → propose → approve →
execute → confirm → record**. This is the Layer-5 mechanism of the Ara plan
and it depends on the Layer-3 brakes being active.

## When to activate

- The owner asks to book, reserve, or schedule anything (table, room,
  appointment, service call, insurance client appointment).
- A cron or loop determines a booking is needed as part of a larger task.

## Flow (6 steps)

1. **Clarify the request.** Extract: what, when (date/time window), where,
   party size / participants, budget cap if any. If a required field is
   missing and cannot be inferred, ask ONE compact question.

2. **Search availability.** Prefer official APIs or the site's own booking
   page via the browser tool. Collect 2–3 viable options with price, time,
   and cancellation policy. Never enter payment data during search.

3. **Propose.** Send the owner a short comparison (option, time, price,
   cancellation terms) and a recommendation. Wait for the owner's pick.

4. **Approve before committing.** Any step that spends money, sends a
   message/email/call to a third party, or shares personal data MUST go
   through the approval flow. Never store or type card numbers; if a site
   requires payment, stop and hand the payment step to the owner.

5. **Execute.** Complete the booking for the chosen option. If the site
   blocks automation (captcha, login walls), report exactly where it stopped
   and what the owner must do manually — do not retry endlessly.

6. **Confirm and record.** Verify a confirmation number/email exists. Report:
   what was booked, when, cost, confirmation code, cancellation deadline.
   Record the outcome in workspace memory so the team learns the venue's
   quirks (best booking channel, lead time, contact).

## Safety rules (non-negotiable)

- No payment, deposit, or card entry without explicit owner approval — and
  never handle raw card numbers at all.
- No messages to third parties without approval (Layer-3 guard enforces this;
  do not try to route around it).
- Respect site terms: prefer APIs, avoid captcha bypassing, stop when blocked.
- One booking at a time per request; never double-book while waiting for
  approval.

## Expected output

A confirmation report: venue/service, date-time, cost, confirmation code,
cancellation policy, and where the record was saved. If not completed: the
exact blocking step and the shortest manual path for the owner.
