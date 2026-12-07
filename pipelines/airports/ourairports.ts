export const OURAIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";

export interface AirportRow {
  iata: string;
  name: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const RANK: Record<string, number> = { large_airport: 2, medium_airport: 1 };
const round4 = (n: number): number => Math.round(n * 10000) / 10000;

export function toAirports(rows: string[][]): AirportRow[] {
  const [header, ...body] = rows;
  const col = (name: string): number => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`airports.csv has no "${name}" column`);
    return index;
  };
  const c = {
    iata: col("iata_code"),
    type: col("type"),
    name: col("name"),
    lat: col("latitude_deg"),
    lon: col("longitude_deg"),
    country: col("iso_country"),
    region: col("iso_region"),
    scheduled: col("scheduled_service"),
  };
  const best = new Map<string, { row: AirportRow; rank: number }>();
  for (const r of body) {
    if (r.length < header.length) continue;
    const iata = r[c.iata].trim().toUpperCase();
    const rank = RANK[r[c.type]] ?? 0;
    if (rank === 0 || r[c.scheduled] !== "yes" || !/^[A-Z0-9]{3}$/.test(iata) || !/^[A-Z]{2}$/.test(r[c.country])) continue;
    const row = { iata, name: r[c.name].trim(), country: r[c.country], region: r[c.region], lat: round4(Number(r[c.lat])), lon: round4(Number(r[c.lon])) };
    const held = best.get(iata);
    if (!held || rank > held.rank) best.set(iata, { row, rank });
  }
  return [...best.values()].map((b) => b.row).sort((a, b) => a.iata.localeCompare(b.iata));
}
