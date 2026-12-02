/** A tiny state-machine helper: a transition table plus checks that throw readable errors. */
export type Transitions<S extends string> = Record<S, readonly S[]>;

export class TransitionError extends Error {
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`${machine}: cannot go from ${from} to ${to}`);
    this.name = "TransitionError";
  }
}

export function machine<S extends string>(name: string, table: Transitions<S>) {
  return {
    name,
    table,
    can: (from: S, to: S) => table[from].includes(to),
    assert(from: S, to: S) {
      if (!table[from].includes(to)) throw new TransitionError(name, from, to);
    },
    isTerminal: (state: S) => table[state].length === 0,
  };
}
