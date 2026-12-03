import { clip } from "../../../lib/text";
import { called, lastResult, type MockScript, type MockTurn, userText } from "../mock";
import type { ChatMsg } from "../types";

/**
 * Scripted agents for the insurance demo. Each script reads its brief and the results so far
 * and decides the next move, so the real gateway, approvals and journal are all exercised.
 * Everything specific (who, which policy, what happened) comes from the brief or a tool result,
 * never from a default: a script that can't find a fact says so instead of guessing.
 */
const today = (m: ChatMsg[]) => userText(m).match(/Today is (\d{4}-\d{2}-\d{2})/)?.[1] ?? "2026-12-02";
const vin = (s: string) => s.match(/\b[A-HJ-NPR-Z0-9]{17}\b/)?.[0];
const policyId = (s: string) => s.match(/\bP-\d{4}\b/)?.[0];
const customerId = (s: string) => s.match(/\bCU-\d{4}\b/)?.[0];
const money = (s: string | undefined) => Number(s?.match(/\+?\$(\d+(?:\.\d+)?)/)?.[1]);
const confirmation = (s: string) => s.match(/\bE-\d{4}\b/)?.[0];
const claimNo = (s: string) => s.match(/\bCL-\d{5}\b/)?.[0];
const updates = (m: ChatMsg[]) => userText(m).split("Updates from your teammates:").slice(1).join("\n");
/** The task line itself, without the "Task T-12: " prefix. */
const firstLine = (s: string) => s.split("\n")[0]!.replace(/^Task T-\d+: /, "");

function vehicleFrom(s: string) {
  const m = s.match(/\b(20\d{2})\s+(Honda|Toyota|Ford|Subaru|Mazda|Hyundai|Kia|Nissan)\s+([A-Z][\w-]*)/i);
  return m ? { year: Number(m[1]), make: m[2]!, model: m[3]!, vin: vin(s) ?? "" } : null;
}

interface Contact {
  name: string;
  id: string | null;
  email: string | null;
  phone: string | null;
  first: string;
  last: string;
}

/** The case's contact, from the line the harness adds to each brief: `Policyholder: Sam Lee (CU-1002), email, phone.` */
function contact(s: string): Contact | null {
  const m = s.match(
    /: ([A-Z][\w'-]*(?: [A-Z][\w'-]*)+) \((CU-\d{4})\)(?:, ([^\s,]+@[^\s,]+))?(?:, (\+\d{6,15}))?\./,
  );
  if (!m) return null;
  const name = m[1]!;
  return {
    name,
    id: m[2]!,
    email: m[3] ?? null,
    phone: m[4] ?? null,
    first: name.split(" ")[0]!,
    last: name.split(" ").at(-1)!,
  };
}

/** A person named in free text ("Sam Lee's policy"), when there is no case contact. */
function named(s: string): Contact | null {
  const name =
    s.match(/([A-Z][a-z]+ [A-Z][a-z]+)'s/)?.[1] ??
    s.match(/(?:for|find|about|on)\s+([A-Z][a-z]+ [A-Z][a-z]+)/i)?.[1];
  if (!name) return null;
  return {
    name,
    id: customerId(s) ?? null,
    email: null,
    phone: null,
    first: name.split(" ")[0]!,
    last: name.split(" ").at(-1)!,
  };
}

/** What the customer wrote, from `New text from Sam Lee (CU-1002): "..."`. */
const said = (s: string) => s.match(/New (?:email|text|sms|call) from [^"\n]*?: "([\s\S]*?)"(?=\n|$)/)?.[1];

const isClaim = (s: string) =>
  /\bclaim\b|accident|collision|crash|rear-?ended|hit (me|my)|backed into|dent(ed)?\b|fender|totaled|vandali[sz]|stolen/i.test(
    s,
  );

/** A claim description in the customer's words, without the greeting and the sign-off. */
function lossDescription(words: string) {
  const sentences = words
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((x) =>
      x
        .replace(/^(hi|hello|hey)( there)?[,!.]?\s*/i, "")
        .replace(/^also,?\s+/i, "")
        .replace(
          /,?\s*(and |so )?i (need|want|would like|'d like) to (file|make|open|start) a claim\.?$/i,
          ".",
        )
        .trim(),
    )
    .filter((x) => /\w/.test(x) && !/^(thanks|thank you|cheers)\b/i.test(x))
    .filter((x) => !/^i (need|want|would like|'d like) to (file|make|open|start) a claim/i.test(x));
  const text = sentences.join(" ") || words.trim();
  return `Reported by the policyholder: ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/** The loss date the customer implies: "yesterday" is the day before; otherwise today. */
function lossDate(words: string, todayIso: string) {
  if (!/yesterday|last night/i.test(words)) return todayIso;
  const d = new Date(`${todayIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const lead: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  const up = updates(m);
  const ask = said(brief) ?? firstLine(brief);
  const who = contact(brief) ?? named(ask);
  const handedTo = (agent: string) =>
    m.some(
      (x) =>
        x.role === "assistant" &&
        x.toolCalls?.some((c) => c.name === "handoff" && c.arguments.includes(`"to":"${agent}"`)),
    );

  // A teammate's work didn't happen (a person rejected it, or it failed): stop, say what did and
  // didn't happen, and leave the case open for a person. No notes or closing on a false premise.
  const stopped = up.match(/^T-\d+ \((\w+)\) (failed|cancelled): (.*)$/m);
  if (stopped) {
    const [, agent, state, why] = stopped;
    const name = agent!.charAt(0).toUpperCase() + agent!.slice(1);
    const reason = why!
      .split("{")[0]!
      .replace(/\s*Don't retry it as is\.?/, "")
      .trim();
    const rejected = reason.match(/A person rejected this: (.*)$/)?.[1]?.replace(/\.$/, "");
    const first = who?.first ?? "the customer";
    return {
      text: rejected
        ? `${name}'s step was rejected ("${rejected}"), so I stopped the plan. Nothing went out to ${first}, and the case stays open for a person.`
        : `${name}'s task ${state} (${reason}), so I stopped the plan. Nothing else went out to ${first}, and the case stays open for a person.`,
    };
  }

  // A call came in and Phone took it. Once Phone (and whatever it handed off) is done, note the
  // call on the customer's record and close the case, unless part of the follow-up didn't happen.
  if (/^Incoming call from/.test(firstLine(brief))) {
    const phoneDone = up.match(/^T-\d+ \(phone\) done: (.*)$/m)?.[1]?.split(" {")[0];
    if (!phoneDone) return { text: "Phone is on the call. I'll wrap up when it's done." };
    if (/didn't all go through/.test(phoneDone))
      return {
        text: `Part of the follow-up from ${who?.first ?? "the"} call didn't happen, so the case stays open for a person.`,
      };
    if (!called(m, "add_note") && who?.id)
      return {
        toolCalls: [{ name: "add_note", args: { customer_id: who.id, text: `Phone call. ${phoneDone}` } }],
      };
    if (!called(m, "update_case"))
      return { toolCalls: [{ name: "update_case", args: { status: "closed" } }] };
    return { text: `Wrapped up the call with ${who?.first ?? "the caller"}: ${phoneDone}` };
  }

  // "Did that go through?": answer from where the case's work stands, and tell the customer.
  if (
    who &&
    /did (that|it|this|everything) go through|any (update|news)|what'?s the status|status (of|on)|heard back|is it done/i.test(
      ask,
    )
  ) {
    if (handedTo("comms")) return { text: `Sent ${who.first} a status update.` };
    const work = (brief.split("Work on this case:")[1] ?? "").split("\n").filter((l) => /^- T-\d+/.test(l));
    const open = work.filter((l) => / (queued|running|waiting)\b/.test(l.split(":")[0]!));
    const requests = open.filter((l) => !/for dependency/.test(l.split(":")[0]!)).length;
    const update = open.length
      ? `${requests === 2 ? "both of your requests are" : requests > 2 ? "your requests are" : "your request is"} with our team for a final check. We'll let you know as soon as ${requests > 1 ? "they're" : "it's"} done.`
      : "everything is done on our end. Let us know if anything looks off.";
    const summary = open.length
      ? `${who.first} asked for a status. Still open: ${open.map((l) => l.replace(/^- /, "").split(". ")[0]).join("; ")}.`
      : `${who.first} asked for a status. Everything on this case is done.`;
    const tell = who.phone
      ? `Text ${who.name} at ${who.phone} this status update: "${update}"`
      : who.email
        ? `Email ${who.name} (${who.email}) this status update: "${update}"`
        : null;
    if (!tell) return { text: `${summary} There's no phone or email on file to reply to.` };
    return {
      text: summary,
      toolCalls: [
        { name: "handoff", args: { to: "comms", title: `Status update for ${who.last}`, brief: tell } },
      ],
    };
  }

  if (who && isClaim(ask)) {
    if (!handedTo("intake"))
      return {
        text: `New claim from ${who.name}. Intake, please pull the policy first.`,
        toolCalls: [
          {
            name: "handoff",
            args: {
              to: "intake",
              title: `Find ${who.last}'s policy`,
              brief: `Find ${who.name}'s policy${who.id ? ` (${who.id})` : ""} for a new claim. Report the policy number.`,
            },
          },
        ],
      };
    if (!handedTo("portal")) {
      const pol = policyId(up);
      if (!pol)
        return { text: `Intake couldn't find a policy for ${who.name}, so a person needs to look at this.` };
      const fileIt = {
        name: "handoff",
        args: {
          to: "portal",
          title: `File ${who.last}'s claim on ${pol}`,
          brief: `File a claim on policy ${pol} for ${who.name}. What they told us: "${ask.replace(/\s+/g, " ").trim()}"`,
        },
      };
      const tell = who.phone
        ? `Text ${who.name} at ${who.phone} the claim number from Portal's result, and say an adjuster will be in touch.`
        : who.email
          ? `Email ${who.name} (${who.email}) the claim number from Portal's result, and say an adjuster will be in touch.`
          : null;
      if (!tell)
        return {
          text: `Policy ${pol}. Portal files the claim. There's no phone or email on file, so a person needs to give ${who.first} the claim number.`,
          toolCalls: [fileIt],
        };
      return {
        text: `Policy ${pol}. Portal files the claim; Comms ${who.phone ? "texts" : "emails"} ${who.first} the claim number once it's filed.`,
        toolCalls: [
          fileIt,
          {
            name: "handoff",
            args: {
              to: "comms",
              title: `Send ${who.last} the claim number`,
              depends_on: ["portal"],
              brief: tell,
            },
          },
        ],
      };
    }
    const claim = claimNo(up);
    if (!called(m, "add_note"))
      return {
        toolCalls: [
          {
            name: "add_note",
            args: {
              customer_id: who.id ?? customerId(up),
              text: `Claim ${claim ?? "(number pending)"} filed on ${policyId(up)} from the policyholder's ${/New email/.test(brief) ? "email" : "text"}. Claim number sent to the policyholder.`,
            },
          },
        ],
      };
    if (!called(m, "update_case"))
      return { toolCalls: [{ name: "update_case", args: { status: "closed" } }] };
    return {
      text: `Done: ${who.first}'s claim is filed on ${policyId(up)}${claim ? ` (${claim})` : ""} and they have the claim number.`,
    };
  }

  const v = vehicleFrom(ask);
  if (who && v && /\bVIN\b|vehicle|bought|add (it|the|a|my)|new car/i.test(ask)) {
    if (!handedTo("intake"))
      return {
        text: `New request from ${who.name}: adding a vehicle. Intake, please pull the policy first.`,
        toolCalls: [
          {
            name: "handoff",
            args: {
              to: "intake",
              title: `Find ${who.last}'s policy`,
              brief: `Find ${who.name}'s policy and confirm the details in their email: ${v.year} ${v.make} ${v.model}, VIN ${v.vin}. Report the policy number.`,
            },
          },
        ],
      };
    if (!handedTo("portal")) {
      const pol = policyId(up);
      if (!pol)
        return { text: `Intake couldn't find a policy for ${who.name}, so a person needs to look at this.` };
      if (!who.email)
        return {
          text: `Policy ${pol}, but there's no email on file for ${who.name}, so a person needs to reply.`,
        };
      return {
        text: `Policy ${pol}. Portal adds the car; Comms emails ${who.first} once Portal confirms.`,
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
              title: `Email ${who.last} the confirmation`,
              depends_on: ["portal"],
              brief: `Email ${who.name} (${who.email}) that the ${v.year} ${v.make} ${v.model} is on policy ${pol}, with the confirmation number and the premium change from Portal's result.`,
            },
          },
        ],
      };
    }
    const pol = policyId(up);
    if (!called(m, "add_note")) {
      const conf = confirmation(up) ?? "the confirmation number";
      const change = Number(up.match(/premium_change":(\d+)/)?.[1] ?? up.match(/premium \+\$(\d+)/)?.[1]);
      return {
        toolCalls: [
          {
            name: "add_note",
            args: {
              customer_id: who.id ?? customerId(up),
              text: `Added ${v.year} ${v.make} ${v.model} (VIN ${v.vin}) to ${pol}. Confirmation ${conf}${change ? `, premium +$${change}/yr` : ""}. Confirmation emailed to the policyholder.`,
            },
          },
        ],
      };
    }
    if (!called(m, "update_case"))
      return { toolCalls: [{ name: "update_case", args: { status: "closed" } }] };
    return {
      text: `Done: the ${v.model} is on ${pol} (${confirmation(up) ?? "confirmed"}) and ${who.first} has the confirmation email.`,
    };
  }

  if (!handedTo("intake"))
    return {
      toolCalls: [
        {
          name: "handoff",
          args: { to: "intake", title: firstLine(brief).slice(0, 60), brief: firstLine(brief) },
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
  const line = firstLine(brief);
  // The CRM searches names, emails, phones and policy numbers (not customer IDs).
  const query = named(line)?.name ?? contact(brief)?.name ?? policyId(line);
  if (!query) return { text: "I couldn't tell which customer this is about. Who should I look up?" };
  if (!called(m, "search_customers")) return { toolCalls: [{ name: "search_customers", args: { query } }] };
  const cust = customerId(lastResult(m, "search_customers") ?? "");
  if (!cust) return { text: `I couldn't find ${query} in the CRM.` };
  if (!called(m, "get_customer"))
    return { toolCalls: [{ name: "get_customer", args: { customer_id: cust } }] };
  if (!called(m, "search_documents"))
    return {
      toolCalls: [
        { name: "search_documents", args: { query: "declarations vehicle premium", customer_id: cust } },
      ],
    };
  const rec = lastResult(m, "get_customer") ?? "";
  const who = rec.split(" · ")[0];
  const pol = policyId(rec);
  if (!pol) return { text: `${who} has no policy on file.` };
  const v = vehicleFrom(line);
  if (v)
    return {
      text: `${who}, policy ${pol}. The email asks to add a ${v.year} ${v.make} ${v.model}, VIN ${v.vin}; the VIN is 17 characters and valid.`,
    };
  // A question about the policy: read its declarations page and say what's on it.
  const decl = (lastResult(m, "search_documents") ?? "").match(
    new RegExp(`^(D-\\d+): Declarations page, ${pol}`, "m"),
  )?.[1];
  if (decl && !called(m, "get_document"))
    return { toolCalls: [{ name: "get_document", args: { document_id: decl } }] };
  const page = lastResult(m, "get_document")?.split("\n\n")[1];
  const facts = page
    ?.split(/(?<=\.)\s+/)
    .filter((x) => !/^(Policy P-|Named insured)/.test(x))
    .join(" ");
  return { text: `${who}, policy ${pol}. ${facts ?? "No declarations page on file."}` };
};

const portal: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  const line = firstLine(brief);
  const pol = policyId(line) ?? policyId(brief);
  if (!pol) return { text: "I need a policy number to work in the carrier portal." };
  if (/claim|loss/i.test(line)) {
    if (!called(m, "portal_open_record"))
      return {
        text: `Opening ${pol} to file the claim.`,
        toolCalls: [{ name: "portal_open_record", args: { policy_id: pol } }],
      };
    const filed = lastResult(m, "portal_file_claim");
    if (!filed) {
      // The customer's words if Lead passed them on; otherwise whatever follows "for <name>:".
      const words = line.match(/told us: "([\s\S]*?)"/)?.[1] ?? line.match(/:\s*(.+)$/)?.[1] ?? line;
      const amount = Number(words.match(/\$(\d[\d,]*)/)?.[1]?.replace(/,/g, ""));
      return {
        text: amount
          ? `Claim form ready, with the $${amount} estimate they gave.`
          : "Claim form ready. They didn't give a damage estimate, so I've left it blank for the adjuster.",
        toolCalls: [
          {
            name: "portal_file_claim",
            args: {
              policy_id: pol,
              loss_date: lossDate(words, today(m)),
              description: lossDescription(words),
              ...(amount > 0 ? { estimated_amount: amount } : {}),
            },
          },
        ],
      };
    }
    if (/^(rejected|error)/.test(filed)) return { text: `The claim wasn't filed: ${filed}` };
    return { text: `Claim filed on ${pol}. Claim number ${claimNo(filed)}.` };
  }
  const v = vehicleFrom(line);
  if (!v?.vin) return { text: "I need the vehicle's year, make, model and VIN to add it." };
  const eff = line.match(/effective (\d{4}-\d{2}-\d{2})/)?.[1] ?? today(m);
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
  const line = firstLine(brief);
  if (/draft/i.test(line) && /renew/i.test(line)) {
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
  const who = contact(brief) ?? named(line);
  const first = who?.first ?? "there";
  const claim = claimNo(brief);
  const pol = policyId(line) ?? policyId(brief);
  const status = line.match(/status update: "([\s\S]*?)"/)?.[1];

  if (/^(text|sms)\b/i.test(line)) {
    const phone = line.match(/\+\d{6,15}/)?.[0] ?? who?.phone;
    if (!phone) return { text: "There's no phone number to text." };
    const res = lastResult(m, "send_sms");
    if (!res)
      return {
        text: "Drafted the text.",
        toolCalls: [
          {
            name: "send_sms",
            args: {
              to: phone,
              body: status
                ? `Hi ${first}, ${status}`
                : claim
                  ? `Hi ${first}, your claim is filed${pol ? ` on policy ${pol}` : ""}. Claim number ${claim}. An adjuster will be in touch about next steps.`
                  : `Hi ${first}, this is the agency following up on your request. We'll be in touch shortly.`,
            },
          },
        ],
      };
    return { text: /^(rejected|error|blocked)/.test(res) ? `Not sent: ${res}` : `Texted ${first}.` };
  }

  const to = line.match(/\(([^()\s]+@[^()\s]+)\)/)?.[1] ?? who?.email;
  if (!to) return { text: "There's no email address to write to." };
  const res = lastResult(m, "send_email");
  if (!res) {
    const v = vehicleFrom(line);
    const conf = confirmation(brief);
    const change = Number(brief.match(/premium_change":(\d+)/)?.[1] ?? money(brief));
    const email = status
      ? { subject: "An update on your request", body: `Hi ${first},\n\n${status}\n\nBest,\nThe agency` }
      : claim
        ? {
            subject: `Your claim ${claim} is filed`,
            body: `Hi ${first},\n\nYour claim is filed${pol ? ` on policy ${pol}` : ""}. Your claim number is ${claim}. An adjuster will be in touch about next steps.\n\nBest,\nThe agency`,
          }
        : v
          ? {
              subject: `Your ${v.year} ${v.model} is on policy ${pol}`,
              body: `Hi ${first},\n\nYour ${v.year} ${v.make} ${v.model} is now on policy ${pol}${conf ? ` (confirmation ${conf})` : ""}.${change ? ` Your premium changes by +$${change} a year.` : ""}\n\nBest,\nThe agency`,
            }
          : {
              subject: "An update from the agency",
              body: `Hi ${first},\n\n${line}\n\nBest,\nThe agency`,
            };
    return {
      text: `Drafted the ${claim ? "claim" : "confirmation"} email.`,
      toolCalls: [{ name: "send_email", args: { to, ...email } }],
    };
  }
  return { text: /^(rejected|error)/.test(res) ? `Not sent: ${res}` : `Sent ${first} the email.` };
};

/** What the caller has said so far, oldest first (the call channel prefixes it "Caller:"). */
const callerLines = (m: ChatMsg[]) =>
  m
    .filter((x): x is Extract<ChatMsg, { role: "user" }> => x.role === "user")
    .flatMap((x) => x.content.split("\n"))
    .filter((l) => l.startsWith("Caller: "))
    .map((l) => l.slice(8).trim());

const phone: MockScript = (req) => {
  const m = req.messages;
  const brief = userText(m);
  if (!/Live call from/.test(brief)) return { text: `Noted: ${firstLine(brief)}` };
  const who = contact(brief);
  const first = who?.first ?? "there";
  const up = updates(m);
  const heard = callerLines(m);
  const last = heard.at(-1) ?? "";
  const handed = m.some((x) => x.role === "assistant" && x.toolCalls?.some((c) => c.name === "handoff"));

  // The call is over: sum it up, then report what the teammates did once they're done.
  if (/The call dropped|The caller hung up/.test(brief)) {
    if (up) {
      const claim = claimNo(up);
      const stopped = [...up.matchAll(/^T-\d+ \((\w+)\) (?:failed|cancelled): (.*)$/gm)].map(
        ([, agent, why]) =>
          `${agent === "comms" ? "the text to the customer" : `${agent}'s step`} didn't happen (${clip(
            why!
              .split(" {")[0]!
              .replace(/^.*?\): /, "")
              .replace(/^Blocked by policy: /, "")
              .replace(/\. Don't retry.*$/, ""),
            110,
          )})`,
      );
      if (stopped.length)
        return {
          text: `Follow-up from the call didn't all go through: ${claim ? `claim ${claim} is filed, but ` : ""}${stopped.join("; ")}. A person needs to finish it.`,
        };
      return {
        text: `Follow-up from the call is done${claim ? `: claim ${claim} is filed and ${first} has the number by text` : ""}.`,
      };
    }
    return {
      text: handed
        ? `Call with ${who?.name ?? "the caller"} ended. ${heard.length ? `They said: "${clip(heard.join(" "), 160)}". ` : ""}The follow-up is with the team.`
        : `Call with ${who?.name ?? "the caller"} ended${heard.length ? `. They said: "${clip(heard.join(" "), 160)}"` : " before they said anything"}. Nothing to follow up.`,
    };
  }

  // Look the caller up before greeting them by name: a number alone isn't proof of who's calling.
  if (!who) {
    if (!heard.length)
      return { text: "Thanks for calling. I don't recognize this number. Who am I speaking with?" };
    return {
      text: "Thanks. I can't match you to a policy on this line, so I'll have someone call you back to verify. Is this the best number?",
    };
  }
  if (!called(m, "get_customer"))
    return { toolCalls: [{ name: "get_customer", args: { customer_id: who.id } }] };
  // Right after its own handoffs Phone has already said what happens next: wait for the caller.
  const lastTurn = m.findLast((x) => x.role === "assistant");
  if (
    m.at(-1)?.role === "tool" &&
    lastTurn?.role === "assistant" &&
    lastTurn.toolCalls?.some((c) => c.name === "handoff")
  )
    return {};
  const record = lastResult(m, "get_customer") ?? "";
  const pol = policyId(record);
  if (!heard.length)
    return {
      text: `Hi ${first}, thanks for calling. I can see your ${pol ? `policy ${pol}` : "account"}. How can I help today?`,
    };

  // A claim: take the facts, hand it to Portal and Comms, and promise only a text.
  const claimWords = heard.filter(isClaim);
  if (claimWords.length && !handed) {
    if (!pol)
      return {
        text: `I'm sorry to hear that, ${first}. I can't find a policy to file it on, so a teammate will call you back to sort it out.`,
      };
    const told = heard.join(" ").replace(/\s+/g, " ").trim();
    const tell = who.phone
      ? `Text ${who.name} at ${who.phone} the claim number from Portal's result, and say an adjuster will be in touch.`
      : null;
    return {
      text: `I'm sorry to hear that, ${first}. I've passed it to our claims team. A person checks it before it's filed, and ${tell ? "you'll get a text with your claim number" : "we'll be in touch with your claim number"} once it is. Is there anything else?`,
      toolCalls: [
        {
          name: "handoff",
          args: {
            to: "portal",
            title: `File ${who.last}'s claim on ${pol}`,
            brief: `File a claim on policy ${pol} for ${who.name}, reported by phone. What they told us: "${told}"`,
          },
        },
        ...(tell
          ? [
              {
                name: "handoff",
                args: {
                  to: "comms",
                  title: `Text ${who.last} the claim number`,
                  depends_on: ["portal"],
                  brief: tell,
                },
              },
            ]
          : []),
      ],
    };
  }
  if (/\b(no|nope|that'?s (it|all)|nothing else|thanks|thank you|bye|goodbye)\b/i.test(last))
    return { text: `You're welcome, ${first}. Take care, and goodbye.` };
  if (claimWords.length)
    return {
      text: "Thanks. If you think of anything else, reply to our text and the team will see it. Anything else for now?",
    };
  return {
    text: "I can help with a claim or questions about your policy. What's going on?",
  };
};

export const insuranceScripts: Record<string, MockScript> = {
  "insurance:lead": lead,
  "insurance:intake": intake,
  "insurance:portal": portal,
  "insurance:comms": comms,
  "insurance:phone": phone,
};
