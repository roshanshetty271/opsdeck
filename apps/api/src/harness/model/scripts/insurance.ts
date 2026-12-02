import { called, lastResult, type MockScript, type MockTurn, userText } from "../mock";
import type { ChatMsg } from "../types";

/**
 * Scripted agents for the insurance demo. Each script reads its brief and the results so far
 * and decides the next move, so the real gateway, approvals and journal are all exercised.
 */
const today = (m: ChatMsg[]) => userText(m).match(/Today is (\d{4}-\d{2}-\d{2})/)?.[1] ?? "2026-12-02";
const vin = (s: string) => s.match(/\b[A-HJ-NPR-Z0-9]{17}\b/)?.[0];
const policyId = (s: string) => s.match(/\bP-\d{4}\b/)?.[0];
const customerId = (s: string) => s.match(/\bCU-\d{4}\b/)?.[0];
const money = (s: string | undefined) => Number(s?.match(/\+?\$(\d+(?:\.\d+)?)/)?.[1]);
const confirmation = (s: string) => s.match(/\bE-\d{4}\b/)?.[0];
const claimNo = (s: string) => s.match(/\bCL-\d{5}\b/)?.[0];
const updates = (m: ChatMsg[]) => userText(m).split("Updates from your teammates:").slice(1).join("\n");

function vehicleFrom(s: string) {
  const m = s.match(/\b(20\d{2})\s+(Honda|Toyota|Ford|Subaru|Mazda|Hyundai|Kia|Nissan)\s+([A-Z][\w-]*)/i);
  return m ? { year: Number(m[1]), make: m[2]!, model: m[3]!, vin: vin(s) ?? "" } : null;
}

const lead: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  const up = updates(m);
  const handedTo = (agent: string) =>
    m.some(
      (x) =>
        x.role === "assistant" &&
        x.toolCalls?.some((c) => c.name === "handoff" && c.arguments.includes(`"to":"${agent}"`)),
    );

  if (/CR-V|vehicle|VIN/i.test(brief)) {
    const v = vehicleFrom(brief) ?? { year: 2024, make: "Honda", model: "CR-V", vin: vin(brief) ?? "" };
    if (!handedTo("intake"))
      return {
        text: "New request from Jordan Smith: adding a vehicle. Intake, please pull the policy first.",
        toolCalls: [
          {
            name: "handoff",
            args: {
              to: "intake",
              title: "Find Smith's policy",
              brief: `Find Jordan Smith's policy and confirm the details in their email: ${v.year} ${v.make} ${v.model}, VIN ${v.vin}. Report the policy number.`,
            },
          },
        ],
      };
    if (!handedTo("portal")) {
      const pol = policyId(up) ?? "P-1001";
      return {
        text: `Policy ${pol}. Portal adds the car; Comms emails Jordan once Portal confirms.`,
        toolCalls: [
          {
            name: "handoff",
            args: {
              to: "portal",
              title: `Add ${v.year} ${v.model} to ${pol}`,
              brief: `Add the ${v.year} ${v.make} ${v.model}, VIN ${v.vin}, to policy ${pol}, effective ${today(m)}. Read back the premium change before submitting.`,
            },
          },
          {
            name: "handoff",
            args: {
              to: "comms",
              title: "Email Smith the confirmation",
              depends_on: ["portal"],
              brief: `Email Jordan Smith (jordan.smith@example.com) that the ${v.year} ${v.make} ${v.model} is on policy ${pol}, with the confirmation number and the premium change from Portal's result.`,
            },
          },
        ],
      };
    }
    if (!called(m, "add_note")) {
      const conf = confirmation(up) ?? "the confirmation number";
      const change = Number(up.match(/premium_change":(\d+)/)?.[1] ?? up.match(/premium \+\$(\d+)/)?.[1]);
      return {
        toolCalls: [
          {
            name: "add_note",
            args: {
              customer_id: customerId(brief) ?? "CU-1001",
              text: `Added ${v.year} ${v.make} ${v.model} (VIN ${v.vin}) to ${policyId(brief + up) ?? "P-1001"}. Confirmation ${conf}${change ? `, premium +$${change}/yr` : ""}. Confirmation emailed to the policyholder.`,
            },
          },
        ],
      };
    }
    if (!called(m, "update_case"))
      return { toolCalls: [{ name: "update_case", args: { status: "closed" } }] };
    return {
      text: `Done: the CR-V is on ${policyId(brief + up) ?? "P-1001"} (${confirmation(up) ?? "confirmed"}) and Jordan has the confirmation email.`,
    };
  }

  if (/claim|accident|fender/i.test(brief)) {
    if (!handedTo("portal"))
      return { toolCalls: [{ name: "handoff", args: { to: "portal", title: "File the claim", brief } }] };
    return { text: `Claim filed${claimNo(up) ? `: ${claimNo(up)}` : ""}.` };
  }

  if (!handedTo("intake"))
    return {
      toolCalls: [
        {
          name: "handoff",
          args: {
            to: "intake",
            title: brief
              .split("\n")[0]!
              .replace(/^Task T-\d+: /, "")
              .slice(0, 60),
            brief: brief.split("\n")[0]!.replace(/^Task T-\d+: /, ""),
          },
        },
      ],
    };
  return {
    text:
      up
        .replace(/^T-\d+ \(intake\) done: /m, "")
        .split("{")[0]!
        .trim() || "Done.",
  };
};

const intake: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  if (/renew/i.test(brief)) {
    if (!called(m, "list_open_items")) return { toolCalls: [{ name: "list_open_items", args: {} }] };
    const found = (lastResult(m, "list_open_items") ?? "")
      .split("\n")
      .map((l) => l.replace(/^OI-\d+: /, ""))
      .join("; ");
    if (/draft|remind/i.test(brief) && !called(m, "handoff"))
      return {
        text: `Two policies renew next month: Priya Patel (P-1003, January 10) and Diego Alvarez (P-1004, January 22). Comms, over to you for the reminders.`,
        toolCalls: [
          {
            name: "handoff",
            args: {
              to: "comms",
              title: "Draft renewal reminders",
              brief:
                "Draft renewal reminder emails for Priya Patel (P-1003, renews January 10) and Diego Alvarez (P-1004, renews January 22). Drafts only; don't send.",
            },
          },
        ],
      };
    return {
      text: called(m, "handoff")
        ? "Comms drafted both reminders for review."
        : `Renewing next month: ${found}`,
    };
  }
  const name =
    brief.match(/(?:for|find|about|on)\s+([A-Z][a-z]+ [A-Z][a-z]+)/)?.[1] ??
    brief.match(/([A-Z][a-z]+ [A-Z][a-z]+)'s/)?.[1] ??
    policyId(brief) ??
    "Smith";
  if (!called(m, "search_customers"))
    return { toolCalls: [{ name: "search_customers", args: { query: name } }] };
  const cust = customerId(lastResult(m, "search_customers") ?? "");
  if (!cust) return { text: `I couldn't find ${name} in the CRM.` };
  if (!called(m, "get_customer"))
    return { toolCalls: [{ name: "get_customer", args: { customer_id: cust } }] };
  if (!called(m, "search_documents"))
    return {
      toolCalls: [
        { name: "search_documents", args: { query: "declarations vehicle premium", customer_id: cust } },
      ],
    };
  const rec = lastResult(m, "get_customer") ?? "";
  const pol = policyId(rec) ?? "";
  const v = vehicleFrom(brief);
  return {
    text: `${rec.split(" · ")[0]}, policy ${pol}. ${v ? `The email asks to add a ${v.year} ${v.make} ${v.model}, VIN ${v.vin}; the VIN is 17 characters and valid.` : "Declarations page found."}`,
  };
};

const portal: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  const pol = policyId(brief) ?? "P-1001";
  if (/claim|accident|fender|loss/i.test(brief)) {
    if (!called(m, "portal_open_record"))
      return { toolCalls: [{ name: "portal_open_record", args: { policy_id: pol } }] };
    const filed = lastResult(m, "portal_file_claim");
    if (!filed) {
      const amount = Number(brief.match(/\$(\d[\d,]*)/)?.[1]?.replace(/,/g, "") ?? 450);
      return {
        toolCalls: [
          {
            name: "portal_file_claim",
            args: {
              policy_id: pol,
              loss_date: today(m),
              description: "Low-speed collision in a parking lot; rear bumper damage, no injuries.",
              estimated_amount: amount,
            },
          },
        ],
      };
    }
    if (/^(rejected|error)/.test(filed)) return { text: `The claim wasn't filed: ${filed}` };
    return { text: `Claim filed on ${pol}. Claim number ${claimNo(filed)}.` };
  }
  const v = vehicleFrom(brief) ?? { year: 2024, make: "Honda", model: "CR-V", vin: vin(brief) ?? "" };
  const eff = brief.match(/effective (\d{4}-\d{2}-\d{2})/)?.[1] ?? today(m);
  if (!called(m, "portal_open_record"))
    return {
      text: `Opening ${pol} in the carrier portal.`,
      toolCalls: [{ name: "portal_open_record", args: { policy_id: pol } }],
    };
  if (!called(m, "portal_fill_form"))
    return {
      toolCalls: [{ name: "portal_fill_form", args: { policy_id: pol, vehicle: v, effective_date: eff } }],
    };
  const submitted = lastResult(m, "portal_submit");
  const quote =
    submitted && /Quote changed/.test(submitted)
      ? Number(submitted.match(/now says \+\$(\d+)/)?.[1])
      : money(lastResult(m, "portal_fill_form"));
  if (!submitted || /Quote changed/.test(submitted)) {
    const turn: MockTurn = {
      toolCalls: [
        {
          name: "portal_submit",
          args: { policy_id: pol, vehicle: v, effective_date: eff, expected_premium_change: quote },
        },
      ],
    };
    if (!submitted) turn.text = `Form filled. The premium goes up $${quote} a year. Ready to submit.`;
    else turn.text = `The quote changed to +$${quote} a year. Asking again with the new number.`;
    return turn;
  }
  if (/^(rejected|error)/.test(submitted)) return { text: `Not submitted: ${submitted}` };
  return {
    text: `Endorsement submitted on ${pol}. Confirmation ${confirmation(submitted)}, premium +$${money(submitted.match(/\+\$\d+/)?.[0]) || quote} a year.`,
  };
};

const comms: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  if (/draft/i.test(brief) && /renew/i.test(brief)) {
    if (!called(m, "draft_email"))
      return {
        toolCalls: [
          {
            name: "draft_email",
            args: {
              to: "priya.patel@example.com",
              subject: "Your policy renews on January 10",
              body: "Hi Priya,\n\nYour auto policy P-1003 renews on January 10. Reply if anything has changed and we'll review your coverage.\n\nThe agency",
            },
          },
          {
            name: "draft_email",
            args: {
              to: "diego.alvarez@example.com",
              subject: "Your policy renews on January 22",
              body: "Hi Diego,\n\nYour auto policy P-1004 renews on January 22. Reply if anything has changed and we'll review your coverage.\n\nThe agency",
            },
          },
        ],
      };
    return { text: "Two renewal reminders drafted for review: Priya Patel and Diego Alvarez." };
  }
  if (/text|sms/i.test(brief)) {
    const phone = brief.match(/\+1\d{10}/)?.[0] ?? "+15555550102";
    const res = lastResult(m, "send_sms");
    if (!res)
      return {
        toolCalls: [
          {
            name: "send_sms",
            args: {
              to: phone,
              body: `Hi Sam, your claim is filed. Claim number ${claimNo(brief) ?? "pending"}. We'll be in touch about next steps.`,
            },
          },
        ],
      };
    return { text: /^(rejected|error|blocked)/.test(res) ? `Not sent: ${res}` : "Texted the claim number." };
  }
  const res = lastResult(m, "send_email");
  if (!res) {
    const conf = confirmation(brief) ?? "pending";
    const change = Number(brief.match(/premium_change":(\d+)/)?.[1] ?? money(brief));
    return {
      text: "Drafted the confirmation email.",
      toolCalls: [
        {
          name: "send_email",
          args: {
            to: "jordan.smith@example.com",
            subject: "Your 2024 CR-V is on policy P-1001",
            body: `Hi Jordan,\n\nYour 2024 Honda CR-V is now on policy P-1001 (confirmation ${conf}). Your premium changes by +$${change} a year.\n\nBest,\nThe agency`,
          },
        },
      ],
    };
  }
  return { text: /^(rejected|error)/.test(res) ? `Not sent: ${res}` : "Sent Jordan the confirmation email." };
};

const phone: MockScript = (req) => {
  const brief = userText(req.messages);
  return { text: `Noted: ${brief.split("\n")[0]}` };
};

export const insuranceScripts: Record<string, MockScript> = {
  "insurance:lead": lead,
  "insurance:intake": intake,
  "insurance:portal": portal,
  "insurance:comms": comms,
  "insurance:phone": phone,
};
