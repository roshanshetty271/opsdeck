/** Injectable time, so lease expiry and approval expiry can be tested without waiting. */
export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };

export class FakeClock implements Clock {
  constructor(private t = Date.parse("2026-12-02T14:00:00.000Z")) {}
  now() {
    return this.t;
  }
  advance(ms: number) {
    this.t += ms;
  }
}

export const iso = (ms: number) => new Date(ms).toISOString();
