export type ToolId = "award-price" | "points" | "compare" | "eligibility";

export interface Tool {
  id: ToolId;
  path: `/tools/${ToolId}/`;
  name: string;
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
    description: "What a flight costs in each program's points, from its published chart.",
    example: "/tools/award-price/?from=JFK&to=HND&cabin=BUSINESS&carrier=JL",
    live: false,
  },
  {
    id: "points",
    path: "/tools/points/",
    name: "Where can my points go",
    description: "Every program a card or bank currency can reach, with ratios and limits.",
    example: "/tools/points/?from=chase-ur",
    live: false,
  },
  {
    id: "compare",
    path: "/tools/compare/",
    name: "Compare cards",
    description: "Two or more cards side by side: fees, offers, earning and transfers.",
    example: "/tools/compare/?cards=chase-sapphire-preferred,amex-gold",
    live: false,
  },
  {
    id: "eligibility",
    path: "/tools/eligibility/",
    name: "Can I get it?",
    description: "Whether a card's issuer rules would let you apply, from the cards you hold.",
    example: "/tools/eligibility/?card=chase-sapphire-preferred",
    live: false,
  },
];

export function liveTools(tools: readonly Tool[] = TOOLS): Tool[] {
  return tools.filter((tool) => tool.live);
}
