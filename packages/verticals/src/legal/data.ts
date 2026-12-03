import type { CrmNote, Customer, DocumentSeed, InboxSeed, OpenItem, PortalPolicy } from "../types";

// Every name, case number, court and address here is fictional.
export const customers: Customer[] = [
  {
    id: "CU-3001",
    name: "Marcus Bell",
    email: "marcus.bell@example.com",
    phone: "+15555550301",
    timezone: "America/New_York",
    smsConsent: true,
    optedOut: false,
    policies: ["CV-3001"],
    address: "17 Quarry Lane, Springfield",
    version: 1,
  },
  {
    id: "CU-3002",
    name: "Elena Petrova",
    email: "elena.petrova@example.com",
    phone: "+15555550302",
    timezone: "America/New_York",
    smsConsent: true,
    optedOut: false,
    policies: ["CV-3002"],
    address: "401 Canal Street, Riverton",
    version: 1,
  },
  {
    id: "CU-3003",
    name: "Owen Gallagher",
    email: "owen.gallagher@example.com",
    phone: "+15555550303",
    timezone: "America/Chicago",
    smsConsent: false,
    optedOut: false,
    policies: ["CV-3003"],
    address: "8 Foundry Row, Springfield",
    version: 1,
  },
  {
    id: "CU-3004",
    name: "Fatima Haddad",
    email: "fatima.haddad@example.com",
    phone: "+15555550304",
    timezone: "America/Denver",
    smsConsent: true,
    optedOut: false,
    policies: ["CV-3004"],
    address: "55 Aspen Court, Lakeside",
    version: 1,
  },
  {
    id: "CU-3005",
    name: "Ray Dominguez",
    email: "ray.dominguez@example.com",
    phone: "+15555550305",
    timezone: "America/Los_Angeles",
    smsConsent: true,
    optedOut: true,
    policies: ["CV-3005"],
    address: "3 Seaview Drive, Bayview",
    version: 1,
  },
];

export const notes: CrmNote[] = [
  {
    id: "N-1",
    customerId: "CU-3001",
    text: "Engagement letter signed 2026-09-14. Prefers texts for scheduling.",
    author: "Jamal Reed",
    at: "2026-09-14T15:00:00.000Z",
  },
  {
    id: "N-2",
    customerId: "CU-3002",
    text: "Lease documents received; waiting on landlord's response to the demand letter.",
    author: "Jamal Reed",
    at: "2026-11-20T19:30:00.000Z",
  },
];

export const openItems: OpenItem[] = [
  { id: "OI-1", customerId: "CU-3003", title: "Discovery responses due", due: "2026-12-16" },
  { id: "OI-2", customerId: "CU-3004", title: "Mediation statement due", due: "2026-12-22" },
];

/** Court cases, as the county court's e-filing portal shows them. */
export const courtCases: PortalPolicy[] = [
  {
    id: "CV-3001",
    holder: "Marcus Bell",
    customerId: "CU-3001",
    line: "Civil, small claims",
    status: "Open",
    annualPremium: 75,
    renewalDate: "2026-12-15",
    vehicles: [],
  },
  {
    id: "CV-3002",
    holder: "Elena Petrova",
    customerId: "CU-3002",
    line: "Civil, landlord-tenant",
    status: "Open",
    annualPremium: 240,
    renewalDate: "2027-01-12",
    vehicles: [],
  },
  {
    id: "CV-3003",
    holder: "Owen Gallagher",
    customerId: "CU-3003",
    line: "Civil, contract",
    status: "Open",
    annualPremium: 435,
    renewalDate: "2027-02-03",
    vehicles: [],
  },
  {
    id: "CV-3004",
    holder: "Fatima Haddad",
    customerId: "CU-3004",
    line: "Civil, employment",
    status: "Open",
    annualPremium: 435,
    renewalDate: "2027-01-28",
    vehicles: [],
  },
  {
    id: "CV-3005",
    holder: "Ray Dominguez",
    customerId: "CU-3005",
    line: "Civil, small claims",
    status: "Closed",
    annualPremium: 75,
    renewalDate: "2026-08-04",
    vehicles: [],
  },
];

export const documents: DocumentSeed[] = [
  {
    id: "D-1",
    customerId: "CU-3001",
    title: "Case summary, CV-3001",
    kind: "case_summary",
    text: "Case CV-3001, Bell v. Lakeview Rentals LLC. Client: Marcus Bell. Small claims, security deposit dispute, $2,400. Hearing set for 2026-12-15 at 9:00 AM, Department 4. No prior continuances.",
  },
  {
    id: "D-2",
    customerId: "CU-3002",
    title: "Case summary, CV-3002",
    kind: "case_summary",
    text: "Case CV-3002, Petrova v. Canal Street Holdings. Client: Elena Petrova. Landlord-tenant, repairs and rent abatement. Case management conference 2027-01-12.",
  },
  {
    id: "D-3",
    customerId: null,
    title: "Firm handbook: moving a hearing",
    kind: "handbook",
    text: "A request to move a hearing is filed as a motion to continue through the court's e-filing portal. State the hearing date and the client's reason. An attorney approves every court filing. Tell the client the filing number and that the court decides; never promise a new date.",
  },
];

export const inbox: InboxSeed[] = [
  {
    messageId: "<hearing-0001@mail.example.com>",
    from: "marcus.bell@example.com",
    fromName: "Marcus Bell",
    subject: "Hearing on December 15",
    body: "Hi, I just found out my knee surgery is scheduled for December 15, the same day as my small claims hearing. Can you ask the court to move the hearing? Thanks, Marcus",
    receivedAt: "2026-12-02T14:00:00.000Z",
  },
];
