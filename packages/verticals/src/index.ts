import { accounting } from "./accounting";
import { healthcare } from "./healthcare";
import { insurance } from "./insurance";
import { legal } from "./legal";
import type { Vertical } from "./types";

export * from "./types";
export { accounting, healthcare, insurance, legal };

/** Insertion order is the order the vertical dropdown shows. */
export const verticals: Record<string, Vertical> = { insurance, healthcare, legal, accounting };
export const getVertical = (id: string): Vertical => verticals[id] ?? insurance;
