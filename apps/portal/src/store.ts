import {
  type PortalPolicy,
  type PortalTheme,
  type PortalVehicle,
  portalTheme,
  type Vertical,
} from "@opsdeck/verticals";

export interface Submission {
  number: string;
  type: string; // "Endorsement", or the theme's filing type ("Claim", "Prior authorization", ...)
  policyId: string;
  summary: string;
  notes: string;
  amount: number | null; // null: a claim filed before anyone estimated the damage
  at: string;
}

const makeFactor: Record<string, number> = {
  honda: 20,
  toyota: 18,
  ford: 25,
  subaru: 19,
  mazda: 17,
  hyundai: 16,
};

/** The carrier's own records. Nothing outside this website can read or change them except through its pages. */
export class PortalStore {
  policies: PortalPolicy[];
  readonly theme: PortalTheme;
  submissions: Submission[] = [];
  surcharge = 0; // a rate change between quote and submit (used to show a stale quote being caught)
  private endorsementSeq = 5521;
  private claimSeq = 88231;

  constructor(
    v: Vertical,
    readonly name = v.portal.name,
  ) {
    this.policies = structuredClone(v.portal.policies);
    this.theme = portalTheme(v);
  }

  find(q: string) {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return this.policies.filter((p) =>
      [p.id, p.holder, ...p.vehicles.map((v) => v.vin)].some((f) => f.toLowerCase().includes(s)),
    );
  }

  get(id: string) {
    return this.policies.find((p) => p.id === id.toUpperCase()) ?? null;
  }

  /** Annual premium change for adding a vehicle. 2024 Honda CR-V: +$212. */
  quote(v: Pick<PortalVehicle, "year" | "make">) {
    return (
      120 + Math.max(0, v.year - 2012) * 6 + (makeFactor[v.make.trim().toLowerCase()] ?? 22) + this.surcharge
    );
  }

  endorse(policyId: string, v: PortalVehicle, effective: string, notes: string): Submission {
    const p = this.get(policyId)!;
    const amount = this.quote(v);
    p.vehicles.push(v);
    p.annualPremium += amount;
    const s: Submission = {
      number: `E-${this.endorsementSeq++}`,
      type: "Endorsement",
      policyId: p.id,
      summary: `Add ${v.year} ${v.make} ${v.model} (${v.vin}) effective ${effective}`,
      notes,
      amount,
      at: new Date().toISOString(),
    };
    this.submissions.push(s);
    return s;
  }

  fileClaim(
    policyId: string,
    lossDate: string,
    description: string,
    amount: number | null,
    notes: string,
  ): Submission {
    const s: Submission = {
      number: `${this.theme.filing.prefix}${this.claimSeq++}`,
      type: this.theme.filing.type,
      policyId: policyId.toUpperCase(),
      summary: `${this.theme.filing.date} ${lossDate}: ${description}`,
      notes,
      amount,
      at: new Date().toISOString(),
    };
    this.submissions.push(s);
    return s;
  }
}
