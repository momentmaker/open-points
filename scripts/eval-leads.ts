import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { checkLead } from "../pipelines/leads/check.js";
import { DiskJsonStore, LeadFinder } from "../pipelines/leads/finder.js";
import { describeValue } from "../pipelines/leads/questions.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import type { Lead, LeadValue } from "../pipelines/leads/types.js";
import { htmlToText } from "../pipelines/text/text.js";

interface LeadCase {
  id: string;
  card_id: string;
  card: string;
  path: string;
  audience: "new" | "existing";
  date: string;
  to: LeadValue;
  confirm_url: string;
}

const root = join(import.meta.dirname, "..");
const { cases } = JSON.parse(readFileSync(join(root, "eval", "lead-set.json"), "utf-8")) as { cases: LeadCase[] };
const fetcher = new PoliteFetcher({ cache: new DiskCache(join(root, ".cache", "fetch")), hostClock: new DiskHostClock(join(root, ".cache", "hosts")) });
const robots = new RobotsGate(fetcher);
const finder = new LeadFinder(undefined, new DiskJsonStore(join(root, ".cache", "leads")));
const categories = Object.keys(
  (JSON.parse(readFileSync(join(root, "data", "global", "taxonomy", "categories.json"), "utf-8")) as { categories: object }).categories,
);
const today = new Date().toISOString().slice(0, 10);
let found = 0;

const sameValue = (a: LeadValue, b: LeadValue) => (Object.keys(b) as (keyof LeadValue)[]).every((k) => b[k] === null || a[k] === b[k]);
const sameDate = (got: string, want: string) => (want.length === 7 ? got.slice(0, 7) === want : got === want);

for (const c of cases) {
  const who = c.audience === "existing" ? "existing cardholders" : "new applicants";
  const question = `When did the ${c.card}'s annual fee change to ${describeValue(c.path, { amount: c.to.amount_minor ?? 0 })} for ${who}? Give the effective date and a source.`;
  const leads = await finder.find(c.card, [question], today);
  const confirmed: Lead[] = [];
  for (const lead of leads) {
    const allowed = await robots.allowed(lead.source_url).catch(() => false);
    if (!allowed) continue;
    const page = await fetcher.get(lead.source_url).catch(() => ({ status: 0, body: "" }));
    const checked = page.status === 200 ? checkLead(lead, htmlToText(page.body), categories) : null;
    if (checked?.status === "confirmed") confirmed.push(checked.lead);
  }
  const hit = confirmed.find(
    (l) => l.path === c.path && (l.audience === c.audience || l.audience === "all") && sameValue(l.to, c.to) && sameDate(l.date, c.date),
  );
  if (hit) found += 1;
  const dates = confirmed.filter((l) => l.path === c.path).map((l) => `${l.audience} ${l.date}`).join(", ") || "none";
  console.log(`${c.id}: ${hit ? "ok" : "MISSED"} (confirmed leads: ${dates})`);
}

const report = finder.report();
console.log(`\nfound ${found} of ${cases.length}; session calls ${report.calls}, API equivalent $${report.apiEquivalentUsd.toFixed(2)}`);
if (found < cases.length) process.exit(1);
