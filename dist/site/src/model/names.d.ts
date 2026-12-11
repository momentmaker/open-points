import { type Dataset, type Entity } from "../../../src/state.js";
export declare function displayName(issuerName: string, name: string): string;
export declare function categoryNames(dataset: Dataset): Record<string, string>;
export declare function entityOf(dataset: Dataset, id: string, from: string): Entity;
export declare function entityName(dataset: Dataset, id: string, today: string, from: string): string;
