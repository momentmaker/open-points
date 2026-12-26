export type Redirects = Readonly<Record<string, string>>;
export declare const REDIRECTS_FILE = "redirects.json";
export declare function parseRedirects(text: string): Redirects;
export declare function resolveId(redirects: Redirects, id: string): string;
