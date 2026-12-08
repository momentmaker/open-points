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

// OurAirports still prints China's pre-2017 numeric province codes; ISO 3166-2:CN now uses letters,
// and that is what award charts name.
const CN_PROVINCE_LETTERS: Record<string, string> = {
  "11": "BJ", "12": "TJ", "13": "HE", "14": "SX", "15": "NM", "21": "LN", "22": "JL", "23": "HL",
  "31": "SH", "32": "JS", "33": "ZJ", "34": "AH", "35": "FJ", "36": "JX", "37": "SD", "41": "HA",
  "42": "HB", "43": "HN", "44": "GD", "45": "GX", "46": "HI", "50": "CQ", "51": "SC", "52": "GZ",
  "53": "YN", "54": "XZ", "61": "SN", "62": "GS", "63": "QH", "64": "NX", "65": "XJ",
};

export function currentRegion(region: string): string {
  const numeric = /^CN-(\d{2})$/.exec(region);
  const letters = numeric ? CN_PROVINCE_LETTERS[numeric[1]] : undefined;
  return letters ? `CN-${letters}` : region;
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
    const row = { iata, name: r[c.name].trim(), country: r[c.country], region: currentRegion(r[c.region]), lat: round4(Number(r[c.lat])), lon: round4(Number(r[c.lon])) };
    const held = best.get(iata);
    if (!held || rank > held.rank) best.set(iata, { row, rank });
  }
  return [...best.values()].map((b) => b.row).sort((a, b) => a.iata.localeCompare(b.iata));
}
