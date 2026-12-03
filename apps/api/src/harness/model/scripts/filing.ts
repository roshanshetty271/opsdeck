import { clip } from "../../../lib/text";
import { called, lastResult, type MockScript, userText } from "../mock";
import type { ChatMsg } from "../types";

/**
 * Scripted agents for verticals whose headline is "file something in a portal, then tell the
 * customer": a prior authorization (clinic), a court filing (law firm), a penalty relief request
 * (tax firm). One playbook, parameterized per vertical. As in the insurance scripts, every fact
 * about the customer comes from the brief or a tool result; a missing fact is said, not guessed.
 */
export interface FilingSpec {
  vertical: string;
  /** "the clinic", "the firm": how messages are signed. */
  signOff: string;
  customerWord: string; // "patient", "client"
  recordNoun: string; // "membership", "case", "account"
  recordRe: RegExp; // a record number: /\bMBR-\d{4}\b/
  filingNoun: string; // "prior authorization", "motion to continue", "penalty relief request"
  refNoun: string; // "reference number", "filing number", "request number"
  refRe: RegExp; // the portal's confirmation: /\bPA-\d{5}\b/
  /** Customer words that call for the filing. */
  isRequest: RegExp;
  /** The filing's description, from what the customer said and what Intake found. */
  describe(said: string, found: string | null): string;
  /** Whether the customer's own dollar figure goes on the form. */
  carriesAmount: boolean;
  text(first: string, ref: string | undefined, record: string | undefined): string;
  email(
    first: string,
    ref: string | undefined,
    record: string | undefined,
  ): { subject: string; body: string };
}

const today = (m: ChatMsg[]) => userText(m).match(/Today is (\d{4}-\d{2}-\d{2})/)?.[1] ?? "2026-12-02";
const customerId = (s: string) => s.match(/\bCU-\d{4}\b/)?.[0];
const updates = (m: ChatMsg[]) => userText(m).split("Updates from your teammates:").slice(1).join("\n");
const firstLine = (s: string) => s.split("\n")[0]!.replace(/^Task T-\d+: /, "");
const said = (s: string) => s.match(/New (?:email|text|sms|call) from [^"\n]*?: "([\s\S]*?)"(?=\n|$)/)?.[1];
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** What the caller has said so far, oldest first (the call channel prefixes it "Caller:"). */
const callerLines = (m: ChatMsg[]) =>
  m
    .filter((x): x is Extract<ChatMsg, { role: "user" }> => x.role === "user")
    .flatMap((x) => x.content.split("\n"))
    .filter((l) => l.startsWith("Caller: "))
    .map((l) => l.slice(8).trim());
const quoted = (s: string, label: string) => s.match(new RegExp(`${label}: "([\\s\\S]*?)"`))?.[1];

interface Contact {
  name: string;
  id: string | null;
  email: string | null;
  phone: string | null;
  first: string;
  last: string;
}

/** The case contact line the harness adds to each brief: `Patient: Alicia Romero (CU-2001), email, phone.` */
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

function named(s: string): Contact | null {
  const name =
    s.match(/([A-Z][a-z]+ [A-Z][a-z]+)'s/)?.[1] ??
    s.match(/(?:for|find|about|on|ask)\s+([A-Z][a-z]+ [A-Z][a-z]+)/)?.[1];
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

/** The customer's statements, without greetings, questions, thanks or the sign-off. */
export function statements(words: string) {
  const kept = oneLine(words)
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.replace(/^(hi|hello|hey|dear [^,]+)( there)?[,!.]?\s*/i, "").trim())
    .filter((x) => /\w/.test(x) && !x.endsWith("?") && !/^(thanks|thank you|cheers|best|regards)\b/i.test(x));
  return kept.join(" ") || oneLine(words);
}

/** What a teammate's update says, without the JSON result. */
const outcomeOf = (up: string, agent: string) =>
  up
    .match(new RegExp(`^T-\\d+ \\(${agent}\\) done: (.*)$`, "m"))?.[1]
    ?.split(" {")[0]
    ?.trim();

export function filingScripts(spec: FilingSpec): Record<string, MockScript> {
  const record = (s: string) => s.match(spec.recordRe)?.[0];
  const ref = (s: string) => s.match(spec.refRe)?.[0];

  const lead: MockScript = (req) => {
    const m = req.messages;
    // Teammates by their names in this vertical, read from the team roster in the system prompt.
    const mate = (id: string) => req.system.match(new RegExp(`^- (.+) \\(${id}\\):`, "m"))?.[1] ?? id;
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

    // A teammate's step didn't happen: stop, say so, and leave the case open for a person.
    const stopped = up.match(/^T-\d+ \((\w+)\) (failed|cancelled): (.*)$/m);
    if (stopped) {
      const [, agent, state, why] = stopped;
      const reason = why!
        .split("{")[0]!
        .replace(/\s*Don't retry it as is\.?/, "")
        .trim();
      const rejected = reason.match(/A person rejected this: (.*)$/)?.[1]?.replace(/\.$/, "");
      const first = who?.first ?? `the ${spec.customerWord}`;
      return {
        text: rejected
          ? `${mate(agent!)}'s step was rejected ("${rejected}"), so I stopped the plan. Nothing went out to ${first}, and the case stays open for a person.`
          : `${mate(agent!)}'s task ${state} (${reason}), so I stopped the plan. Nothing else went out to ${first}, and the case stays open for a person.`,
      };
    }

    // A call came in and Phone took it. Once Phone (and whatever it handed off) is done, note the
    // call on the customer's record and close the case, unless part of the follow-up didn't happen.
    if (/^Incoming call from/.test(firstLine(brief))) {
      const phoneDone = up.match(/^T-\d+ \(phone\) done: (.*)$/m)?.[1]?.split(" {")[0];
      if (!phoneDone) return { text: `${mate("phone")} is on the call. I'll wrap up when it's done.` };
      if (/didn't all go through/.test(phoneDone))
        return {
          text: `Part of the follow-up from ${who ? `${who.first}'s` : "the"} call didn't happen, so the case stays open for a person.`,
        };
      if (!called(m, "add_note") && who?.id)
        return {
          toolCalls: [{ name: "add_note", args: { customer_id: who.id, text: `Phone call. ${phoneDone}` } }],
        };
      if (!called(m, "update_case"))
        return { toolCalls: [{ name: "update_case", args: { status: "closed" } }] };
      return { text: `Wrapped up the call with ${who?.first ?? "the caller"}: ${phoneDone}` };
    }

    if (who && spec.isRequest.test(ask)) {
      if (!handedTo("intake"))
        return {
          text: `New request from ${who.name}. ${mate("intake")}, please pull the ${spec.recordNoun} first.`,
          toolCalls: [
            {
              name: "handoff",
              args: {
                to: "intake",
                title: `Find ${who.last}'s ${spec.recordNoun}`,
                brief: `Find ${who.name}'s ${spec.recordNoun}${who.id ? ` (${who.id})` : ""} for a ${spec.filingNoun}. Report the ${spec.recordNoun} number and anything on file that bears on the request.`,
              },
            },
          ],
        };
      if (!handedTo("portal")) {
        const rec = record(up);
        if (!rec)
          return {
            text: `Intake couldn't find a ${spec.recordNoun} for ${who.name}, so a person needs to look at this.`,
          };
        // Intake's findings without its opening "Alicia Romero, membership MBR-2001." line.
        const found = outcomeOf(up, "intake")
          ?.replace(new RegExp(`^[^.]*\\b${rec}\\.\\s*`), "")
          .trim();
        const fileIt = {
          name: "handoff",
          args: {
            to: "portal",
            title: `File ${who.last}'s ${spec.filingNoun}`,
            brief: oneLine(
              `File a ${spec.filingNoun} on ${rec} for ${who.name}. What they told us: "${oneLine(ask).replace(/"/g, "'")}"${found ? ` What Intake found: "${found.replace(/"/g, "'")}"` : ""}`,
            ),
          },
        };
        const tell = who.phone
          ? `Text ${who.name} at ${who.phone} the ${spec.refNoun} from Portal's result.`
          : who.email
            ? `Email ${who.name} (${who.email}) the ${spec.refNoun} from Portal's result.`
            : null;
        if (!tell)
          return {
            text: `${rec}. ${mate("portal")} files the ${spec.filingNoun}. There's no phone or email on file, so a person needs to tell ${who.first}.`,
            toolCalls: [fileIt],
          };
        return {
          text: `${rec}. ${mate("portal")} files the ${spec.filingNoun}; ${mate("comms")} ${who.phone ? "texts" : "emails"} ${who.first} the ${spec.refNoun} once it's in.`,
          toolCalls: [
            fileIt,
            {
              name: "handoff",
              args: {
                to: "comms",
                title: `Send ${who.last} the ${spec.refNoun}`,
                depends_on: ["portal"],
                brief: tell,
              },
            },
          ],
        };
      }
      const number = ref(up);
      if (!called(m, "add_note"))
        return {
          toolCalls: [
            {
              name: "add_note",
              args: {
                customer_id: who.id ?? customerId(up),
                text: `${spec.filingNoun.charAt(0).toUpperCase()}${spec.filingNoun.slice(1)} ${number ?? "(number pending)"} filed on ${record(up)} from the ${spec.customerWord}'s ${/New email/.test(brief) ? "email" : "message"}. ${spec.refNoun.charAt(0).toUpperCase()}${spec.refNoun.slice(1)} sent to the ${spec.customerWord}.`,
              },
            },
          ],
        };
      if (!called(m, "update_case"))
        return { toolCalls: [{ name: "update_case", args: { status: "closed" } }] };
      return {
        text: `Done: ${who.first}'s ${spec.filingNoun} is filed on ${record(up)}${number ? ` (${number})` : ""} and they have the ${spec.refNoun}.`,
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
    const line = firstLine(brief);
    if (/open items|deadlines?|follow-?ups?/i.test(line) && !named(line)) {
      if (!called(m, "list_open_items")) return { toolCalls: [{ name: "list_open_items", args: {} }] };
      return { text: `Open items: ${(lastResult(m, "list_open_items") ?? "").split("\n").join("; ")}` };
    }
    // The CRM searches names, emails, phones and record numbers (not customer IDs).
    const query = named(line)?.name ?? contact(brief)?.name ?? record(line);
    if (!query)
      return { text: `I couldn't tell which ${spec.customerWord} this is about. Who should I look up?` };
    if (!called(m, "search_customers")) return { toolCalls: [{ name: "search_customers", args: { query } }] };
    const cust = customerId(lastResult(m, "search_customers") ?? "");
    if (!cust) return { text: `I couldn't find ${query} in our records.` };
    if (!called(m, "get_customer"))
      return { toolCalls: [{ name: "get_customer", args: { customer_id: cust } }] };
    const rec = lastResult(m, "get_customer") ?? "";
    const who = rec.split(" · ")[0]!.replace(/ \(CU-\d{4}\)$/, "");
    const recNo = record(rec);
    if (!recNo) return { text: `${who} has no ${spec.recordNoun} on file.` };
    if (!called(m, "list_customer_documents"))
      return { toolCalls: [{ name: "list_customer_documents", args: { customer_id: cust } }] };
    const list = lastResult(m, "list_customer_documents") ?? "";
    const docId = (list.match(new RegExp(`^(D-\\d+): .*${recNo}`, "m")) ?? list.match(/^(D-\d+):/m))?.[1];
    if (docId && !called(m, "get_document"))
      return { toolCalls: [{ name: "get_document", args: { document_id: docId } }] };
    const page = lastResult(m, "get_document")?.split("\n\n")[1];
    const facts = page
      ?.split(/(?<=\.)(?<!\bv\.)\s+/) // not after "Bell v. Lakeview"
      .filter((x) => !x.includes(recNo) && !x.includes(who))
      .join(" ");
    return { text: `${who}, ${spec.recordNoun} ${recNo}. ${facts || "Nothing else on file."}` };
  };

  const portal: MockScript = (req) => {
    const m = req.messages;
    const brief = userText(m);
    const line = firstLine(brief);
    const rec = record(line) ?? record(brief);
    if (!rec) return { text: `I need a ${spec.recordNoun} number to work in the portal.` };
    if (!called(m, "portal_open_record"))
      return {
        text: `Opening ${rec} in the portal.`,
        toolCalls: [{ name: "portal_open_record", args: { policy_id: rec } }],
      };
    const filed = lastResult(m, "portal_file_claim");
    if (!filed) {
      const words = quoted(line, "told us") ?? line.match(/:\s*(.+)$/)?.[1] ?? line;
      const found = quoted(line, "What Intake found") ?? null;
      const amount = spec.carriesAmount
        ? Number(words.match(/\$(\d[\d,]*(?:\.\d+)?)/)?.[1]?.replace(/,/g, ""))
        : 0;
      return {
        text: amount
          ? `The ${spec.filingNoun} is ready, with the $${amount} they told us about.`
          : `The ${spec.filingNoun} is ready to file.`,
        toolCalls: [
          {
            name: "portal_file_claim",
            args: {
              policy_id: rec,
              loss_date: today(m),
              description: spec.describe(statements(words), found),
              ...(amount > 0 ? { estimated_amount: amount } : {}),
            },
          },
        ],
      };
    }
    if (/^(rejected|error|denied|blocked)/.test(filed)) return { text: `Not filed: ${filed}` };
    const number = ref(filed);
    if (!number) return { text: `The portal didn't show a ${spec.refNoun}: ${filed}` };
    return {
      text: `Filed the ${spec.filingNoun} on ${rec}. ${spec.refNoun.charAt(0).toUpperCase()}${spec.refNoun.slice(1)} ${number}.`,
    };
  };

  const comms: MockScript = (req) => {
    const m = req.messages;
    const brief = userText(m);
    const line = firstLine(brief);
    const who = contact(brief) ?? named(line);
    const first = who?.first ?? "there";
    const number = ref(brief);
    const rec = record(brief);
    if (/^(text|sms)\b/i.test(line)) {
      const phone = line.match(/\+\d{6,15}/)?.[0] ?? who?.phone;
      if (!phone) return { text: "There's no phone number to text." };
      const res = lastResult(m, "send_sms");
      if (!res)
        return {
          text: "Drafted the text.",
          toolCalls: [{ name: "send_sms", args: { to: phone, body: spec.text(first, number, rec) } }],
        };
      return { text: /^(rejected|error|blocked|denied)/.test(res) ? `Not sent: ${res}` : `Texted ${first}.` };
    }
    const to = line.match(/\(([^()\s]+@[^()\s]+)\)/)?.[1] ?? who?.email;
    if (!to) return { text: "There's no email address to write to." };
    const res = lastResult(m, "send_email");
    if (!res)
      return {
        text: "Drafted the email.",
        toolCalls: [{ name: "send_email", args: { to, ...spec.email(first, number, rec) } }],
      };
    return { text: /^(rejected|error|denied)/.test(res) ? `Not sent: ${res}` : `Sent ${first} the email.` };
  };

  /**
   * Phone on a live call: look the caller up before using their name, answer every line at once,
   * hand the filing and the text to teammates (the caller never waits on an approval), promise only
   * a text, and after the hang-up report exactly what the teammates did and didn't do.
   */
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

    if (/The call dropped|The caller hung up/.test(brief)) {
      if (up) {
        const number = ref(up);
        const stopped = [...up.matchAll(/^T-\d+ \((\w+)\) (?:failed|cancelled): (.*)$/gm)].map(
          ([, agent, why]) =>
            `${agent === "comms" ? `the text to the ${spec.customerWord}` : `${agent}'s step`} didn't happen (${clip(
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
            text: `Follow-up from the call didn't all go through: ${number ? `the ${spec.filingNoun} is filed (${number}), but ` : ""}${stopped.join("; ")}. A person needs to finish it.`,
          };
        return {
          text: `Follow-up from the call is done${number ? `: the ${spec.filingNoun} is filed (${number}) and ${first} has the ${spec.refNoun} by text` : ""}.`,
        };
      }
      return {
        text: handed
          ? `Call with ${who?.name ?? "the caller"} ended. ${heard.length ? `They said: "${clip(heard.join(" "), 160)}". ` : ""}The follow-up is with the team.`
          : `Call with ${who?.name ?? "the caller"} ended${heard.length ? `. They said: "${clip(heard.join(" "), 160)}"` : " before they said anything"}. Nothing to follow up.`,
      };
    }

    // A number alone isn't proof of who's calling: no match, no name, no record.
    if (!who) {
      if (!heard.length)
        return { text: "Thanks for calling. I don't recognize this number. Who am I speaking with?" };
      return {
        text: `Thanks. I can't match you to our records on this line, so someone will call you back to verify. Is this the best number?`,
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
    const rec = record(lastResult(m, "get_customer") ?? "");
    if (!heard.length)
      return {
        text: `Hi ${first}, thanks for calling. I can see your ${rec ? `${spec.recordNoun} ${rec}` : "file"}. How can I help today?`,
      };

    const asked = heard.filter((l) => spec.isRequest.test(l));
    if (asked.length && !handed) {
      if (!rec)
        return {
          text: `Thanks, ${first}. I can't find a ${spec.recordNoun} to file this on, so a teammate will call you back to sort it out.`,
        };
      const told = oneLine(heard.join(" ")).replace(/"/g, "'");
      const tell = who.phone
        ? `Text ${who.name} at ${who.phone} the ${spec.refNoun} from Portal's result.`
        : null;
      return {
        text: `Thanks, ${first}. I've passed this to the team. A person checks it before it's filed, and ${tell ? `you'll get a text with the ${spec.refNoun}` : `we'll be in touch with the ${spec.refNoun}`} once it is. Is there anything else?`,
        toolCalls: [
          {
            name: "handoff",
            args: {
              to: "portal",
              title: `File ${who.last}'s ${spec.filingNoun}`,
              brief: `File a ${spec.filingNoun} on ${rec} for ${who.name}, reported by phone. What they told us: "${told}"`,
            },
          },
          ...(tell
            ? [
                {
                  name: "handoff",
                  args: {
                    to: "comms",
                    title: `Text ${who.last} the ${spec.refNoun}`,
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
    if (asked.length)
      return {
        text: "Thanks. If you think of anything else, reply to our text and the team will see it. Anything else for now?",
      };
    return {
      text: `I can help with a ${spec.filingNoun} or questions about your ${spec.recordNoun}. What's going on?`,
    };
  };

  const v = spec.vertical;
  return {
    [`${v}:lead`]: lead,
    [`${v}:intake`]: intake,
    [`${v}:portal`]: portal,
    [`${v}:comms`]: comms,
    [`${v}:phone`]: phone,
  };
}
