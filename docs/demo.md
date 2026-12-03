# Two-minute demo

Mock mode, no key. Start with a fresh database so the numbers read cleanly: stop the API, delete `apps/api/data/pglite`, and run `bun run dev`. Open http://localhost:5173 at a window at least 1280 pixels wide.

## Setup (before you present)

- Signed in as **Maya Ortiz (operator)** at the bottom left.
- Lead's chat open. **Customer's phone** closed.
- Sound on, if you'll do the call out loud. Chrome or Edge, with the microphone allowed for this page.

## Script

**0:00. The problem (10 seconds).** "An agency's staff juggle seven tools: the CRM, email, the phone, texts, a carrier portal with no API, a document drive, and a chat app to ask the supervisor. OpsDeck puts a team of AI agents on one screen, and a person approves anything that leaves the building."

**0:10. An email arrives.** Press **Play the demo**. Lead posts a briefing in its own chat and opens a case. Open the case from the sidebar.

**0:20. The team works.** Point out the handoffs: Lead hands Intake the lookup, Intake finds policy P-1001, Lead hands Portal the endorsement and Comms the confirmation (which waits for Portal). The sidebar shows several agents working at once.

**0:35. The portal has no API.** Portal's screen opens on the right: it's driving the carrier's website in its own browser. It fills the form and reads back the quote (+$212 a year).

**0:45. A person decides.** The submission card shows the exact fields. "Maya is an operator, so she can't approve this, and the server enforces it, not just the button." Switch to **Ana Brooks (approver)** and press **Approve v1**.

**1:00. Verified, then written.** Portal submits and reads back confirmation E-5521. Only then does Comms draft the email, with that number in it. Approve it. The email shows as sent in the chat (and in Mailpit, if it's running).

**1:15. The receipt.** The case closes with a receipt: the steps, the approvals, who gave them, and the model cost.

**1:25. A phone call.** Open **Customer's phone**, pick **Sam Lee**, open the **Call** tab, and call. Phone greets Sam by name. Say (or type) "Someone backed into my car at the gym yesterday and dented the bumper." Phone answers at once: it handed the claim to Portal and the text to Comms, and the caller doesn't wait on the approval. Hang up.

**1:45. Close.** "Every action went through one gateway: policies, approvals, an audit log you can verify. That's what makes it safe to run on the cheapest model that works. Switch the dropdown under the logo and the same team runs a clinic, a law firm or a bookkeeping firm."

## If something goes wrong

- **Nothing happens after Play the demo:** the API isn't running. Check the terminal running `bun run dev`.
- **Texts are blocked:** quiet hours (9 PM to 8 AM in the customer's time zone) block texts by policy. In the evening, demo the email flow, or show the block as a feature: the task fails, the case stays open, and nothing claims the text went out.
- **No voice:** the browser can't recognize speech. Use the keyboard button on the call screen to type.
