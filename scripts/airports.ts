import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { formatJson } from "../src/canonical.js";
import { AIRPORTS_ID } from "../src/kinds.js";
import { SCHEMA_BASE } from "../src/schema.js";
import { OURAIRPORTS_URL, parseCsv, toAirports } from "../pipelines/airports/ourairports.js";
import { USER_AGENT } from "../pipelines/fetch/http.js";

const response = await fetch(OURAIRPORTS_URL, { headers: { "user-agent": USER_AGENT } });
if (response.status !== 200) throw new Error(`${OURAIRPORTS_URL} returned HTTP ${response.status}`);
const airports = toAirports(parseCsv(await response.text()));
if (airports.length < 3000) throw new Error(`Only ${airports.length} airports parsed; the CSV format may have changed`);
const path = join(import.meta.dirname, "..", "data", `${AIRPORTS_ID}.json`);
mkdirSync(dirname(path), { recursive: true });
const fetched = new Date().toISOString().slice(0, 10);
writeFileSync(path, formatJson({ $schema: `${SCHEMA_BASE}airports.schema.json`, id: AIRPORTS_ID, source: { url: OURAIRPORTS_URL, fetched }, airports }));
console.log(`Wrote ${airports.length} airports to data/${AIRPORTS_ID}.json`);
