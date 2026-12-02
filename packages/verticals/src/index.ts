import { insurance } from "./insurance";
import type { Vertical } from "./types";

export * from "./types";
export { insurance };

export const verticals: Record<string, Vertical> = { insurance };
export const getVertical = (id: string): Vertical => verticals[id] ?? insurance;
