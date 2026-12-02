import { z } from "zod";

export const LEAD_KINDS = ["blog", "forum", "press-release", "program-announcement", "official-page"] as const;
const PRIMARY_KINDS: ReadonlySet<string> = new Set(["press-release", "program-announcement", "official-page"]);

export const VALID_PATH = /^\/(annual_fee|offers\/public|fx_fee_bps|earn\/[a-z0-9-]+)$/;

export const leadValueSchema = z.object({
  amount_minor: z.number().int().nullable().describe("Annual fee in minor units: $895 is 89500"),
  points: z.number().nullable().describe("Welcome-offer bonus points, or the earn rate's points per $1"),
  spend_minor: z.number().int().nullable().describe("Welcome-offer spend in minor units: $8,000 is 800000"),
  months: z.number().int().nullable().describe("Welcome-offer spending window in months"),
  bps: z.number().int().nullable().describe("Foreign transaction fee in basis points: 3% is 300, none is 0"),
});

export const leadSchema = z.object({
  path: z.string().describe('"/annual_fee", "/offers/public", "/fx_fee_bps", or "/earn/<category>" with "-portal" for rates only through the issuer\'s travel site'),
  audience: z.enum(["new", "existing", "all"]),
  date: z.string().describe("When the change took effect: YYYY-MM-DD, or YYYY-MM if the source gives only the month"),
  from: leadValueSchema.nullable(),
  to: leadValueSchema,
  source_url: z.string(),
  source_kind: z.enum(LEAD_KINDS),
  quote: z.string().nullable().describe("Press releases and issuer pages only: the sentence that states the change, copied exactly"),
});

export const leadsSchema = z.object({ leads: z.array(leadSchema) });

export type Lead = z.infer<typeof leadSchema>;
export type LeadValue = z.infer<typeof leadValueSchema>;

export function isPrimaryKind(kind: Lead["source_kind"]): boolean {
  return PRIMARY_KINDS.has(kind);
}

export type ConfirmedLead = Lead & { near?: boolean };
