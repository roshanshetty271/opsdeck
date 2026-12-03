import type { Agent, ToolPolicy, User } from "@opsdeck/shared";

/** All data is fictional. Each "system" (CRM, portal, documents, mail) seeds from its own slice. */
export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  timezone: string;
  smsConsent: boolean;
  optedOut: boolean;
  policies: string[];
  address: string;
  version: number;
}

export interface CrmNote {
  id: string;
  customerId: string;
  text: string;
  author: string;
  at: string;
  idempotencyKey?: string;
}

export interface OpenItem {
  id: string;
  customerId: string;
  title: string;
  due: string;
}

export interface PortalVehicle {
  year: number;
  make: string;
  model: string;
  vin: string;
}

export interface PortalPolicy {
  id: string;
  holder: string;
  customerId: string;
  line: string;
  status: string;
  annualPremium: number;
  renewalDate: string;
  vehicles: PortalVehicle[];
}

export interface DocumentSeed {
  id: string;
  customerId: string | null;
  title: string;
  kind: string;
  text: string;
}

export interface InboxSeed {
  messageId: string;
  from: string;
  fromName: string;
  subject: string;
  body: string;
  receivedAt: string;
}

export interface VerticalLabels {
  product: string;
  customer: string;
  customers: string;
  portal: string;
  record: string;
}

/**
 * How the outside portal presents itself. Every vertical's portal has the same pages and element
 * IDs, so one set of browser scripts drives them all; only the words change. A record is a
 * policy, a health plan membership, a court case or a taxpayer account; a "filing" is a claim, a
 * prior authorization, a court filing or a penalty appeal.
 */
export interface PortalTheme {
  /** Small print next to the portal's name, e.g. "Agent Portal v4.2". */
  product: string;
  loginAs: string;
  footer: string;
  search: { title: string; hint: string };
  record: {
    noun: string; // "Policy"
    holder: string; // "Named insured"
    line: string; // "Line"
    amount: string; // "Annual premium"
    date: string; // "Renewal date"
  };
  /** The add-a-vehicle endorsement form exists only on the insurance carrier's portal. */
  endorsements: boolean;
  filing: {
    type: string; // "Claim": shown on confirmations and in approval summaries
    link: string; // "First Notice of Loss"
    title: string; // the form's heading
    prefix: string; // confirmation numbers: "CL-88231"
    date: string; // "Date of loss"
    description: string; // "Description"
    amount: string; // the optional dollar field, e.g. "Estimated amount ($)"
    tool: string; // what portal_file_claim does here, for the model
    dateHint: string; // what the loss_date argument means here
  };
}

export const defaultPortalTheme: PortalTheme = {
  product: "Agent Portal v4.2",
  loginAs: "AGENCY-0042",
  footer: "© 2009 Summit Mutual. Best viewed at 1024×768. Session times out after 20 minutes.",
  search: { title: "Policy Search", hint: "Policy #, insured name or VIN" },
  record: {
    noun: "Policy",
    holder: "Named insured",
    line: "Line",
    amount: "Annual premium",
    date: "Renewal date",
  },
  endorsements: true,
  filing: {
    type: "Claim",
    link: "First Notice of Loss",
    title: "First Notice of Loss",
    prefix: "CL-",
    date: "Date of loss",
    description: "Description",
    amount: "Estimated amount ($)",
    tool: "File a first notice of loss (a claim) on a policy.",
    dateHint: "The date of the loss, YYYY-MM-DD.",
  },
};

export interface Vertical {
  id: string;
  name: string;
  labels: VerticalLabels;
  users: User[];
  agents: Agent[];
  policies: ToolPolicy[];
  crm: { customers: Customer[]; notes: CrmNote[]; openItems: OpenItem[] };
  portal: { name: string; policies: PortalPolicy[]; theme?: PortalTheme };
  documents: DocumentSeed[];
  inbox: InboxSeed[];
  examplePrompts: string[];
}

export const portalTheme = (v: Pick<Vertical, "portal">): PortalTheme => v.portal.theme ?? defaultPortalTheme;
