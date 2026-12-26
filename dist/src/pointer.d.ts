export type Change = {
    op: "set";
    path: string;
    from: unknown;
    to: unknown;
} | {
    op: "add";
    path: string;
    to: unknown;
} | {
    op: "remove";
    path: string;
    from: unknown;
};
type Obj = Record<string, unknown>;
export declare class ChangeError extends Error {
}
export declare function parsePointer(path: string): string[];
export declare function deepEqual(a: unknown, b: unknown): boolean;
export declare function applyChange(state: Obj, change: Change): Obj;
export {};
