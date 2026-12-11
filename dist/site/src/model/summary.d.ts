import type { CardView } from "./view.js";
export declare const withArticle: (phrase: string) => string;
export declare function summarize(view: Omit<CardView, "summary">, today: string): string;
