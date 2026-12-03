import type { CrmNote, Customer, DocumentSeed, InboxSeed, OpenItem, PortalPolicy } from "../types";

// Every name, account number, agency and address here is fictional.
export const customers: Customer[] = [
  {
    id: "CU-4001",
    name: "Leah Fischer",
    email: "leah.fischer@example.com",
    phone: "+15555550401",
    timezone: "America/New_York",
    smsConsent: true,
    optedOut: false,
    policies: ["TX-4001"],
    address: "62 Maple Hollow, Springfield",
    version: 1,
  },
  {
    id: "CU-4002",
    name: "Kwame Mensah",
    email: "kwame.mensah@example.com",
    phone: "+15555550402",
    timezone: "America/New_York",
    smsConsent: true,
    optedOut: false,
    policies: ["TX-4002"],
    address: "14 Ferry Road, Riverton",
    version: 1,
  },
  {
    id: "CU-4003",
    name: "Sofia Marino",
    email: "sofia.marino@example.com",
    phone: "+15555550403",
    timezone: "America/Chicago",
    smsConsent: false,
    optedOut: false,
    policies: ["TX-4003"],
    address: "230 Willow Bend, Springfield",
    version: 1,
  },
  {
    id: "CU-4004",
    name: "Darius Webb",
    email: "darius.webb@example.com",
    phone: "+15555550404",
    timezone: "America/Denver",
    smsConsent: true,
    optedOut: false,
    policies: ["TX-4004"],
    address: "9 Ridge Crest, Lakeside",
    version: 1,
  },
  {
    id: "CU-4005",
    name: "Ingrid Solberg",
    email: "ingrid.solberg@example.com",
    phone: "+15555550405",
    timezone: "America/Los_Angeles",
    smsConsent: true,
    optedOut: true,
    policies: ["TX-4005"],
    address: "41 Cove Street, Bayview",
    version: 1,
  },
];

export const notes: CrmNote[] = [
  {
    id: "N-1",
    customerId: "CU-4001",
    text: "2025 return e-filed 2026-04-10. Wants quarterly estimate reminders by text.",
    author: "Priyanka Rao",
    at: "2026-04-10T20:15:00.000Z",
  },
  {
    id: "N-2",
    customerId: "CU-4002",
    text: "Bookkeeping clean-up for the bakery finished through October.",
    author: "Priyanka Rao",
    at: "2026-11-05T17:45:00.000Z",
  },
];

export const openItems: OpenItem[] = [
  { id: "OI-1", customerId: "CU-4003", title: "Q4 estimated payment reminder", due: "2027-01-10" },
  { id: "OI-2", customerId: "CU-4004", title: "1099s for contractors due", due: "2027-01-25" },
];

/** Taxpayer accounts, as the state revenue department's practitioner portal shows them. */
export const accounts: PortalPolicy[] = [
  {
    id: "TX-4001",
    holder: "Leah Fischer",
    customerId: "CU-4001",
    line: "Individual income tax",
    status: "Notice issued",
    annualPremium: 340,
    renewalDate: "2027-04-15",
    vehicles: [],
  },
  {
    id: "TX-4002",
    holder: "Kwame Mensah",
    customerId: "CU-4002",
    line: "Sales and use tax",
    status: "In good standing",
    annualPremium: 0,
    renewalDate: "2027-01-20",
    vehicles: [],
  },
  {
    id: "TX-4003",
    holder: "Sofia Marino",
    customerId: "CU-4003",
    line: "Individual income tax",
    status: "In good standing",
    annualPremium: 0,
    renewalDate: "2027-01-15",
    vehicles: [],
  },
  {
    id: "TX-4004",
    holder: "Darius Webb",
    customerId: "CU-4004",
    line: "Withholding tax",
    status: "In good standing",
    annualPremium: 0,
    renewalDate: "2027-01-31",
    vehicles: [],
  },
  {
    id: "TX-4005",
    holder: "Ingrid Solberg",
    customerId: "CU-4005",
    line: "Individual income tax",
    status: "Payment plan",
    annualPremium: 1180,
    renewalDate: "2027-04-15",
    vehicles: [],
  },
];

export const documents: DocumentSeed[] = [
  {
    id: "D-1",
    customerId: "CU-4001",
    title: "E-file acceptance, 2025 return, TX-4001",
    kind: "efile_ack",
    text: "Account TX-4001. Taxpayer: Leah Fischer. 2025 individual income tax return e-filed on 2026-04-10 and accepted by the state on 2026-04-10, acknowledgment 2025-ACK-77310. The filing deadline was 2026-04-15.",
  },
  {
    id: "D-2",
    customerId: "CU-4002",
    title: "Engagement letter, Mensah Bakery",
    kind: "engagement",
    text: "Monthly bookkeeping and quarterly sales tax returns for Mensah Bakery, account TX-4002.",
  },
  {
    id: "D-3",
    customerId: null,
    title: "Firm handbook: penalty notices",
    kind: "handbook",
    text: "If the state assesses a late-filing penalty on a return we filed on time, request penalty relief through the state's practitioner portal and give the e-file acceptance date as the reason. Penalties over $1,000 need a partner to approve. Tell the client the request number and that the state decides.",
  },
];

export const inbox: InboxSeed[] = [
  {
    messageId: "<penalty-0001@mail.example.com>",
    from: "leah.fischer@example.com",
    fromName: "Leah Fischer",
    subject: "Penalty notice",
    body: "Hi, I got a letter saying I owe a $340 late-filing penalty for my 2025 return, but you filed it on time in April. Can you get this fixed? Thanks, Leah",
    receivedAt: "2026-12-02T14:00:00.000Z",
  },
];
