export type Params = Record<string, string>;
export declare function readParams(search: string, known: readonly string[]): {
    params: Params;
    unknown: string[];
};
export declare function writeParams(params: Params): string;
export declare function listParam(value: string | undefined): string[];
