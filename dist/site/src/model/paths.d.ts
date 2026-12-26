import { type Kind } from "../../../src/kinds.js";
export declare const SITE_URL = "https://op.iexj.com";
export declare const REPO_URL = "https://github.com/momentmaker/open-points";
export declare const INDEX_PAGES: readonly {
    href: string;
    text: string;
}[];
export declare const PAGE_KINDS: ReadonlySet<Kind>;
export declare const PAGES_LIVE: ReadonlySet<Kind>;
export declare function pagePath(id: string): string | null;
export declare function kindOfPagePath(path: string): Kind | null;
export declare function hasPage(id: string): boolean;
export declare function dataUrl(id: string): string;
export declare function dataDirUrl(dir: string): string;
export declare function entityPath(id: string): string;
