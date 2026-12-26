import { type Dataset } from "./state.js";
type Money = {
    amount: number;
    currency: string;
};
type Optional<T> = T | "none" | null;
export interface TransferState {
    from: string;
    to: string;
    ratio: {
        from: number;
        to: number;
    } | null;
    block_bonus: Optional<{
        every: number;
        bonus: number;
    }>;
    minimum: Optional<number>;
    increment: Optional<number>;
    fee: Optional<{
        per_points: number;
        amount: Money;
        cap: Optional<Money>;
    } | {
        annual: Money;
    }>;
    annual_cap: Optional<number>;
    transfer_time: {
        min_hours: number;
        max_hours: number;
    } | null;
    requires_any_card: string[] | null;
    ratio_by_card: Record<string, {
        from: number;
        to: number;
    }> | null;
    status: "announced" | "active" | "ended";
}
export interface Hop extends TransferState {
    transfer: string;
}
export interface Route {
    hops: Hop[];
    bookWith: string;
}
export interface RouteOptions {
    asOf?: string;
    /** Cards the traveler holds. A transfer whose card rule isn't recorded is left out, since we can't say these cards qualify. */
    holding?: string[];
    maxHops?: number;
}
export declare function canBook(dataset: Dataset, programId: string, carrierId: string, opts?: {
    asOf?: string;
}): boolean;
export declare function routes(dataset: Dataset, fromProgram: string, toCarrier: string, opts?: RouteOptions): Route[];
export declare function convert(points: number, hops: Hop[], holding?: string[]): number | null;
export {};
