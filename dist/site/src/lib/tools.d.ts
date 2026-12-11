export type ToolId = "award-price" | "points" | "compare" | "eligibility";
export interface Tool {
    id: ToolId;
    path: `/tools/${ToolId}/`;
    name: string;
    shortForms: string[];
    description: string;
    example: string;
    live: boolean;
}
export declare const TOOLS_PATH = "/tools/";
export declare const TOOLS: readonly Tool[];
export declare function liveTools(tools?: readonly Tool[]): Tool[];
