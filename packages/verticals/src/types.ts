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

export interface Vertical {
  id: string;
  name: string;
  labels: VerticalLabels;
  users: User[];
  agents: Agent[];
  policies: ToolPolicy[];
  crm: { customers: Customer[]; notes: CrmNote[]; openItems: OpenItem[] };
  portal: { name: string; policies: PortalPolicy[] };
  documents: DocumentSeed[];
  inbox: InboxSeed[];
  examplePrompts: string[];
}
