import { type Redirects } from "./redirect-ids.js";
export { parseRedirects, resolveId, type Redirects } from "./redirect-ids.js";
export declare function loadRedirects(root: string): Redirects;
export declare function redirectIssues(redirects: Redirects, ids: ReadonlySet<string>): string[];
