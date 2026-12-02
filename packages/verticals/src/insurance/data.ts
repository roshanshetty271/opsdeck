import type { CrmNote, Customer, DocumentSeed, InboxSeed, OpenItem, PortalPolicy } from "../types";

// Every name, number and address here is fictional.
export const customers: Customer[] = [
  {
    id: "CU-1001",
    name: "Jordan Smith",
    email: "jordan.smith@example.com",
    phone: "+15555550101",
    timezone: "America/New_York",
    smsConsent: true,
    optedOut: false,
    policies: ["P-1001"],
    address: "14 Alder Lane, Springfield",
    version: 1,
  },
  {
    id: "CU-1002",
    name: "Sam Lee",
    email: "sam.lee@example.com",
    phone: "+15555550102",
    timezone: "America/Chicago",
    smsConsent: true,
    optedOut: false,
    policies: ["P-1002"],
    address: "9 Birch Court, Riverton",
    version: 1,
  },
  {
    id: "CU-1003",
    name: "Priya Patel",
    email: "priya.patel@example.com",
    phone: "+15555550103",
    timezone: "America/New_York",
    smsConsent: false,
    optedOut: false,
    policies: ["P-1003"],
    address: "220 Cedar Street, Springfield",
    version: 1,
  },
  {
    id: "CU-1004",
    name: "Diego Alvarez",
    email: "diego.alvarez@example.com",
    phone: "+15555550104",
    timezone: "America/Denver",
    smsConsent: true,
    optedOut: false,
    policies: ["P-1004"],
    address: "5 Dogwood Drive, Lakeside",
    version: 1,
  },
  {
    id: "CU-1005",
    name: "Morgan Chen",
    email: "morgan.chen@example.com",
    phone: "+15555550105",
    timezone: "America/Los_Angeles",
    smsConsent: true,
    optedOut: true,
    policies: ["P-1005"],
    address: "71 Elm Row, Bayview",
    version: 1,
  },
];

export const notes: CrmNote[] = [
  {
    id: "N-1",
    customerId: "CU-1001",
    text: "Prefers email. Asked about bundling home insurance next year.",
    author: "Maya Ortiz",
    at: "2026-10-14T15:02:00.000Z",
  },
  {
    id: "N-2",
    customerId: "CU-1002",
    text: "Teen driver added in August; good-student discount applied.",
    author: "Ana Brooks",
    at: "2026-08-21T18:40:00.000Z",
  },
];

export const openItems: OpenItem[] = [
  { id: "OI-1", customerId: "CU-1003", title: "Renewal review before 2027-01-10", due: "2026-12-20" },
  { id: "OI-2", customerId: "CU-1004", title: "Renewal review before 2027-01-22", due: "2026-12-28" },
];

export const policies: PortalPolicy[] = [
  {
    id: "P-1001",
    holder: "Jordan Smith",
    customerId: "CU-1001",
    line: "Personal auto",
    status: "Active",
    annualPremium: 1480,
    renewalDate: "2027-05-01",
    vehicles: [{ year: 2019, make: "Toyota", model: "Camry", vin: "4T1B11HK5KU000456" }],
  },
  {
    id: "P-1002",
    holder: "Sam Lee",
    customerId: "CU-1002",
    line: "Personal auto",
    status: "Active",
    annualPremium: 1920,
    renewalDate: "2027-03-15",
    vehicles: [{ year: 2021, make: "Subaru", model: "Outback", vin: "4S4BTANC1M3000789" }],
  },
  {
    id: "P-1003",
    holder: "Priya Patel",
    customerId: "CU-1003",
    line: "Personal auto",
    status: "Active",
    annualPremium: 1310,
    renewalDate: "2027-01-10",
    vehicles: [{ year: 2017, make: "Mazda", model: "CX-5", vin: "JM3KFBDL1H0000321" }],
  },
  {
    id: "P-1004",
    holder: "Diego Alvarez",
    customerId: "CU-1004",
    line: "Personal auto",
    status: "Active",
    annualPremium: 1655,
    renewalDate: "2027-01-22",
    vehicles: [{ year: 2020, make: "Ford", model: "F-150", vin: "1FTEW1EP4LF000654" }],
  },
  {
    id: "P-1005",
    holder: "Morgan Chen",
    customerId: "CU-1005",
    line: "Personal auto",
    status: "Active",
    annualPremium: 1205,
    renewalDate: "2027-07-09",
    vehicles: [{ year: 2022, make: "Hyundai", model: "Ioniq 5", vin: "KM8KNDAF1NU000987" }],
  },
];

export const documents: DocumentSeed[] = [
  {
    id: "D-1",
    customerId: "CU-1001",
    title: "Declarations page, P-1001",
    kind: "declarations",
    text: "Policy P-1001. Named insured: Jordan Smith, 14 Alder Lane, Springfield. Personal auto. Vehicle 1: 2019 Toyota Camry, VIN 4T1B11HK5KU000456. Liability 100/300/100. Collision deductible $500. Comprehensive deductible $250. Annual premium $1,480. Term 2026-05-01 to 2027-05-01.",
  },
  {
    id: "D-2",
    customerId: "CU-1002",
    title: "Declarations page, P-1002",
    kind: "declarations",
    text: "Policy P-1002. Named insured: Sam Lee, 9 Birch Court, Riverton. Personal auto. Vehicle 1: 2021 Subaru Outback, VIN 4S4BTANC1M3000789. Liability 250/500/100. Collision deductible $500. Rental reimbursement $40/day. Annual premium $1,920.",
  },
  {
    id: "D-3",
    customerId: null,
    title: "Agency handbook: claims",
    kind: "handbook",
    text: "Collision claims: confirm the policy is active and collision coverage applies, record the loss date, location and a short description, and file through the carrier portal. Claims estimated at $600 or more need an admin to approve the filing. Text the claim number to the policyholder if they have consented to texts.",
  },
  {
    id: "D-4",
    customerId: null,
    title: "Agency handbook: adding a vehicle",
    kind: "handbook",
    text: "Adding a vehicle: confirm the year, make, model and VIN, add it through the carrier portal's endorsement form, read back the premium change before submitting, and email the policyholder the confirmation number and the new premium.",
  },
];

export const inbox: InboxSeed[] = [
  {
    messageId: "<cr-v-0001@mail.example.com>",
    from: "jordan.smith@example.com",
    fromName: "Jordan Smith",
    subject: "New car",
    body: "Hi, I just bought a 2024 Honda CR-V. Please add it to my policy. The VIN is 7FARS6H59RE000123. Thanks, Jordan",
    receivedAt: "2026-12-02T14:00:00.000Z",
  },
];
