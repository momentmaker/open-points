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

export const TOOLS_PATH = "/tools/";

export const TOOLS: readonly Tool[] = [
  {
    id: "award-price",
    path: "/tools/award-price/",
    name: "Award price",
    shortForms: ["award price"],
    description: "What a flight costs in each program's points, from its published chart.",
    example: "/tools/award-price/?from=JFK&to=HND&cabin=business&carrier=JL",
    live: true,
  },
  {
    id: "points",
    path: "/tools/points/",
    name: "Where can my points go",
    shortForms: ["points", "where can my points go"],
    description: "Every program a card or bank currency can reach, with ratios and limits.",
    example: "/tools/points/?from=chase-ur",
    live: true,
  },
  {
    id: "compare",
    path: "/tools/compare/",
    name: "Compare cards",
    shortForms: ["compare"],
    description: "Two or three cards side by side: fees, offers, earning and transfers.",
    example: "/tools/compare/?cards=chase/sapphire-reserve,capital-one/venture-x",
    live: true,
  },
  {
    id: "eligibility",
    path: "/tools/eligibility/",
    name: "Can I get it?",
    shortForms: ["eligibility", "can i get it"],
    description: "Whether an issuer rule we track would block a card or its welcome bonus, from the cards you have opened.",
    example: "/tools/eligibility/?card=chase/sapphire-preferred",
    live: true,
  },
];

export function liveTools(tools: readonly Tool[] = TOOLS): Tool[] {
  return tools.filter((tool) => tool.live);
}
