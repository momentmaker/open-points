import type { AwardExtraction } from "./extract.js";

export const prices = (economy: number | null, business: number | null) => ({ economy, premium: null, business, first: "none" as const });

export function extraction(over: Partial<AwardExtraction> = {}): AwardExtraction {
  return {
    pricing: "chart",
    unit_kind: "points",
    unit_currency: null,
    unit_name: null,
    distance_unit: "mi",
    one_way: "allowed",
    distance_basis: "trip",
    zones: [
      { slug: "North America", name: "North America", rest: false, countries: ["us", "CA"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
      { slug: "Asia 1", name: "Asia 1", rest: false, countries: ["JP"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
    ],
    zone_maps: [],
    tables: [
      {
        carriers: "partners",
        carrier_codes: [],
        trip: "one-way",
        season: null,
        distance_basis: null,
        zone_map: null,
        within: null,
        tier_name: null,
        tier_rank: null,
        connections_change_price: false,
        rows: [{ from: "North America", to: "Asia 1", symmetric: true, distance_min: null, distance_max: null, prices: prices(35000, 75000), page: 0 }],
      },
    ],
    seasons: [],
    surcharges_default: "low",
    surcharges_by_carrier: [{ carrier_code: "LH", level: "high", typical_usd: 450 }, { carrier_code: "ZZ", level: "high", typical_usd: null }],
    dynamic_floor: null,
    dynamic_cap: null,
    dynamic_carrier_codes: [],
    notes: { stopovers: "5,000 points", open_jaw: null, mixed_cabin: null },
    effective: null,
    effective_future: null,
    quotes: [{ page: 0, quote: "Business 75,000" }],
    disagreements: [],
    ...over,
  };
}

export function minimalPdf(text: string): Uint8Array {
  const lines = text.split("\n");
  const height = 50 + lines.length * 14;
  const stream = `BT /F1 12 Tf 14 TL 10 ${height - 50} Td ${lines.map((line) => `(${line}) Tj T*`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
