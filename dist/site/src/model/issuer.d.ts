import { type Dataset } from "../../../src/state.js";
import { type CardsIndexRow } from "./cards-index.js";
import { type EntityBasics, type Named } from "./entity.js";
import type { ListItem } from "./listable.js";
import { type ProgramType } from "./program.js";
export interface IssuerView {
    id: string;
    slug: string;
    name: string;
    official: string | null;
    cards: CardsIndexRow[];
    closed: CardsIndexRow[];
    programs: (Named & {
        type: ProgramType;
    })[];
    changes: ListItem[];
    summary: string;
    basics: EntityBasics;
}
export declare function issuerBasics(dataset: Dataset, id: string, today: string): EntityBasics | null;
export declare function issuerView(dataset: Dataset, id: string, today: string, rows?: CardsIndexRow[]): IssuerView | null;
export declare function issuersIndex(dataset: Dataset, today: string): IssuerView[];
