import type { CrmNote, Customer, DocumentSeed, InboxSeed, OpenItem, PortalPolicy } from "../types";

// Every name, number, plan and address here is fictional.
export const customers: Customer[] = [
  {
    id: "CU-2001",
    name: "Alicia Romero",
    email: "alicia.romero@example.com",
    phone: "+15555550201",
    timezone: "America/New_York",
    smsConsent: true,
    optedOut: false,
    policies: ["MBR-2001"],
    address: "38 Juniper Way, Springfield",
    version: 1,
  },
  {
    id: "CU-2002",
    name: "Ben Okafor",
    email: "ben.okafor@example.com",
    phone: "+15555550202",
    timezone: "America/Chicago",
    smsConsent: true,
    optedOut: false,
    policies: ["MBR-2002"],
    address: "112 Harbor Street, Riverton",
    version: 1,
  },
  {
    id: "CU-2003",
    name: "Hannah Kowalski",
    email: "hannah.kowalski@example.com",
    phone: "+15555550203",
    timezone: "America/New_York",
    smsConsent: false,
    optedOut: false,
    policies: ["MBR-2003"],
    address: "6 Orchard Close, Springfield",
    version: 1,
  },
  {
    id: "CU-2004",
    name: "Tomas Reyes",
    email: "tomas.reyes@example.com",
    phone: "+15555550204",
    timezone: "America/Denver",
    smsConsent: true,
    optedOut: false,
    policies: ["MBR-2004"],
    address: "27 Mesa Road, Lakeside",
    version: 1,
  },
  {
    id: "CU-2005",
    name: "Grace Liu",
    email: "grace.liu@example.com",
    phone: "+15555550205",
    timezone: "America/Los_Angeles",
    smsConsent: true,
    optedOut: true,
    policies: ["MBR-2005"],
    address: "90 Pine Terrace, Bayview",
    version: 1,
  },
];

export const notes: CrmNote[] = [
  {
    id: "N-1",
    customerId: "CU-2001",
    text: "Prefers texts for appointment reminders.",
    author: "Rosa Delgado",
    at: "2026-11-26T16:10:00.000Z",
  },
  {
    id: "N-2",
    customerId: "CU-2002",
    text: "Annual physical booked for January; fasting labs ordered.",
    author: "Rosa Delgado",
    at: "2026-11-18T14:25:00.000Z",
  },
];

export const openItems: OpenItem[] = [
  {
    id: "OI-1",
    customerId: "CU-2003",
    title: "Cardiology referral needs a prior authorization",
    due: "2026-12-18",
  },
  {
    id: "OI-2",
    customerId: "CU-2004",
    title: "Insurance card on file expires 2026-12-31",
    due: "2026-12-30",
  },
];

/** Health plan memberships, as the payer's provider portal shows them. */
export const memberships: PortalPolicy[] = [
  {
    id: "MBR-2001",
    holder: "Alicia Romero",
    customerId: "CU-2001",
    line: "Northgate PPO Silver",
    status: "Eligible",
    annualPremium: 850,
    renewalDate: "2026-12-31",
    vehicles: [],
  },
  {
    id: "MBR-2002",
    holder: "Ben Okafor",
    customerId: "CU-2002",
    line: "Northgate HMO Gold",
    status: "Eligible",
    annualPremium: 0,
    renewalDate: "2026-12-31",
    vehicles: [],
  },
  {
    id: "MBR-2003",
    holder: "Hannah Kowalski",
    customerId: "CU-2003",
    line: "Northgate PPO Bronze",
    status: "Eligible",
    annualPremium: 2600,
    renewalDate: "2026-12-31",
    vehicles: [],
  },
  {
    id: "MBR-2004",
    holder: "Tomas Reyes",
    customerId: "CU-2004",
    line: "Northgate PPO Silver",
    status: "Eligible",
    annualPremium: 1200,
    renewalDate: "2026-12-31",
    vehicles: [],
  },
  {
    id: "MBR-2005",
    holder: "Grace Liu",
    customerId: "CU-2005",
    line: "Northgate HMO Silver",
    status: "Terminated 2026-09-30",
    annualPremium: 0,
    renewalDate: "2026-09-30",
    vehicles: [],
  },
];

export const documents: DocumentSeed[] = [
  {
    id: "D-1",
    customerId: "CU-2001",
    title: "Benefits summary, MBR-2001",
    kind: "benefits",
    text: "Member MBR-2001. Member: Alicia Romero. Plan: Northgate PPO Silver. Advanced imaging (MRI, CT, PET) requires prior authorization. Specialist copay $40. Deductible $1,500, with $850 remaining for 2026.",
  },
  {
    id: "D-2",
    customerId: "CU-2001",
    title: "Visit note, 2026-11-26",
    kind: "visit_note",
    text: "Seen by Dr. Hollis Grant for left knee pain after a fall on 2026-11-22. Swelling and limited range of motion. X-ray negative for fracture. Plan: MRI of the left knee without contrast to rule out a ligament tear.",
  },
  {
    id: "D-3",
    customerId: "CU-2002",
    title: "Benefits summary, MBR-2002",
    kind: "benefits",
    text: "Member MBR-2002. Member: Ben Okafor. Plan: Northgate HMO Gold. Preventive visits covered in full. Referrals required for specialists. No deductible.",
  },
  {
    id: "D-4",
    customerId: null,
    title: "Clinic handbook: prior authorizations",
    kind: "handbook",
    text: "Imaging and specialty referrals: confirm the member is eligible, check whether the plan requires prior authorization, and submit the request through the payer portal with the ordered service and the clinical reason. Text the patient the reference number if they consented to texts. Texts never include diagnoses or test names.",
  },
];

export const inbox: InboxSeed[] = [
  {
    messageId: "<mri-0001@mail.example.com>",
    from: "alicia.romero@example.com",
    fromName: "Alicia Romero",
    subject: "MRI approval",
    body: "Hi, Dr. Grant ordered an MRI of my left knee after my fall last week. Can you get it approved by my insurance? Thanks, Alicia",
    receivedAt: "2026-12-02T14:00:00.000Z",
  },
];
