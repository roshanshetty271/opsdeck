import type { Vertical } from "../types";
import { customers, documents, inbox, notes, openItems, policies as portalPolicies } from "./data";
import { policies, team } from "./team";

export const insurance: Vertical = {
  id: "insurance",
  name: "Insurance agency",
  labels: {
    product: "OpsDeck",
    customer: "Policyholder",
    customers: "Policyholders",
    portal: "Carrier portal",
    record: "Policy",
  },
  users: [
    { id: "u-maya", name: "Maya Ortiz", role: "operator", avatar: "MO" },
    { id: "u-ana", name: "Ana Brooks", role: "approver", avatar: "AB" },
    { id: "u-devon", name: "Devon Park", role: "admin", avatar: "DP" },
  ],
  agents: team,
  policies,
  crm: { customers, notes, openItems },
  portal: { name: "Summit Mutual carrier portal", policies: portalPolicies },
  documents,
  inbox,
  examplePrompts: [
    "Add the new vehicle from Jordan Smith's email to their policy and send the new premium",
    "Find the policies renewing next month and draft reminders",
    "What's on Sam Lee's policy?",
  ],
};
