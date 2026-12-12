import type { Dataset } from "../../../src/state.js";
import type { CardView } from "./view.js";
export type { CardOffer, CardStatus, CardView } from "./view.js";
export { displayName } from "./names.js";
export declare function cardView(dataset: Dataset, id: string, today: string, verified: Record<string, string> | null): CardView | null;
