import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadWatchTargets, watchTargets, type HostsConfig } from "./targets.js";

function card(id: string, official: string, terms: string | null, program = "us/programs/amex-mr") {
  return {
    $schema: "x",
    id,
    initial: { effective: "2024-01-01", state: { name: { en: `Card ${id}` }, program, links: { official, terms } }, sources: [] },
    events: [],
  };
}

function fixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "targets-"));
  mkdirSync(join(root, "data/us/cards/amex"), { recursive: true });
  mkdirSync(join(root, "data/us/programs"), { recursive: true });
  writeFileSync(join(root, "data/us/cards/amex/gold.json"), JSON.stringify(card("us/cards/amex/gold", "https://www.americanexpress.com/gold/", "https://www.americanexpress.com/gold-terms/")));
  const program = { $schema: "x", id: "us/programs/amex-mr", initial: { effective: "2024-01-01", state: { name: { en: "Membership Rewards" }, links: { official: "https://global.americanexpress.com/rewards" } }, sources: [] }, events: [] };
  writeFileSync(join(root, "data/us/programs/amex-mr.json"), JSON.stringify(program));
  return root;
}

test("each card's official and terms links and each program's official link are watched", () => {
  const targets = watchTargets(fixtureRoot(), { render: [] });
  assert.deepEqual(
    targets.map((t) => [t.kind, t.id, t.url]),
    [
      ["card", "us/cards/amex/gold", "https://www.americanexpress.com/gold/"],
      ["card", "us/cards/amex/gold", "https://www.americanexpress.com/gold-terms/"],
      ["program", "us/programs/amex-mr", "https://global.americanexpress.com/rewards"],
    ],
  );
});

test("hosts listed for rendering are rendered", () => {
  const targets = watchTargets(fixtureRoot(), { render: ["www.americanexpress.com"] });
  assert.deepEqual(targets.map((t) => t.render), [true, true, false]);
});

test("a card target carries its name, file and program", () => {
  const [gold] = watchTargets(fixtureRoot(), { render: [] });
  assert.deepEqual([gold.name, gold.file, gold.program], ["Card us/cards/amex/gold", "data/us/cards/amex/gold.json", "us/programs/amex-mr"]);
});

test("a program no card earns into is not watched", () => {
  const root = fixtureRoot();
  mkdirSync(join(root, "data/global/programs"), { recursive: true });
  const airline = { $schema: "x", id: "global/programs/aeroplan", initial: { effective: "2024-01-01", state: { name: { en: "Aeroplan" }, links: { official: "https://www.aircanada.com/aeroplan" } }, sources: [] }, events: [] };
  writeFileSync(join(root, "data/global/programs/aeroplan.json"), JSON.stringify(airline));
  const ids = watchTargets(root, { render: [] }).map((t) => t.id);
  assert.deepEqual(ids, ["us/cards/amex/gold", "us/cards/amex/gold", "us/programs/amex-mr"]);
});

test("a card closed to new applicants is not watched", () => {
  const root = fixtureRoot();
  const green = card("us/cards/amex/green", "https://www.americanexpress.com/green/", null);
  (green.initial.state as Record<string, unknown>).status = "active";
  (green as { events: unknown[] }).events = [
    { key: "2026-07-status", announced: null, effective: "2026-07-23", audience: "all", changes: [{ op: "set", path: "/status", from: "active", to: "closed-to-new" }], sources: [], note: null },
  ];
  writeFileSync(join(root, "data/us/cards/amex/green.json"), JSON.stringify(green));
  assert.deepEqual(watchTargets(root, { render: [] }).map((t) => t.id).filter((id) => id.includes("green")), []);
});

test("official pages of existing charts are watched as chart targets", () => {
  const root = fixtureRoot();
  mkdirSync(join(root, "data/global/award-charts"), { recursive: true });
  mkdirSync(join(root, "pipelines/charts"), { recursive: true });
  writeFileSync(join(root, "data/global/award-charts/aeroplan.json"), JSON.stringify({ $schema: "x", id: "global/award-charts/aeroplan", initial: { effective: "2026-12-08", state: { program: "global/programs/aeroplan" }, sources: [] }, events: [] }));
  writeFileSync(join(root, "pipelines/charts/targets.json"), JSON.stringify({
    "global/programs/aeroplan": { name: "Aeroplan", pages: [{ url: "https://www.aircanada.com/chart", kind: "official-page", render: true }, { url: "https://blog.example/aeroplan", kind: "blog", render: false }] },
    "global/programs/no-chart-yet": { name: "Later", pages: [{ url: "https://later.example/chart", kind: "official-page", render: false }] },
  }));
  const charts = watchTargets(root, { render: [] }).filter((t) => t.kind === "chart");
  assert.deepEqual(charts, [{ kind: "chart", id: "global/award-charts/aeroplan", file: "data/global/award-charts/aeroplan.json", name: "Aeroplan award chart", url: "https://www.aircanada.com/chart", render: true, program: null }]);
});

function chartRoot(targetsJson: string): string {
  const root = fixtureRoot();
  mkdirSync(join(root, "data/global/award-charts"), { recursive: true });
  mkdirSync(join(root, "pipelines/charts"), { recursive: true });
  for (const slug of ["aeroplan", "broken", "nopages"]) {
    writeFileSync(join(root, `data/global/award-charts/${slug}.json`), JSON.stringify({ $schema: "x", id: `global/award-charts/${slug}`, initial: { effective: "2026-12-08", state: {}, sources: [] }, events: [] }));
  }
  writeFileSync(join(root, "pipelines/charts/targets.json"), targetsJson);
  return root;
}

const GOOD_ENTRY = { name: "Aeroplan", pages: [{ url: "https://www.aircanada.com/chart", kind: "official-page", render: false }] };
const CARD_AND_PROGRAM = [
  ["card", "us/cards/amex/gold"],
  ["card", "us/cards/amex/gold"],
  ["program", "us/programs/amex-mr"],
];

test("a chart page with an unparseable URL is skipped with a warning", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const root = chartRoot(JSON.stringify({
    "global/programs/broken": { name: "Broken", pages: [{ url: "not a url", kind: "official-page", render: false }] },
    "global/programs/aeroplan": GOOD_ENTRY,
  }));
  const targets = watchTargets(root, { render: [] });
  assert.deepEqual(targets.map((t) => [t.kind, t.id]).slice(0, 3), CARD_AND_PROGRAM);
  assert.deepEqual(targets.filter((t) => t.kind === "chart").map((t) => t.id), ["global/award-charts/aeroplan"]);
  assert.equal(warn.mock.callCount(), 1);
});

test("a chart whose only official page is skipped is watched through its blog pages instead", () => {
  const root = chartRoot(JSON.stringify({
    "global/programs/aeroplan": { name: "Aeroplan", pages: [
      { url: "https://www.aircanada.com/chart", kind: "official-page", render: false },
      { url: "https://blog.example/aeroplan", kind: "blog", render: false },
    ] },
  }));
  const load = loadWatchTargets(root, { render: [], skip: [{ host: "www.aircanada.com", reason: "blocks the runners", since: "2026-12-27" }] });
  assert.deepEqual(load.targets.filter((t) => t.kind === "chart").map((t) => [t.url, t.secondary]), [["https://blog.example/aeroplan", true]]);
  assert.deepEqual(load.skipped.map((s) => s.target.url), ["https://www.aircanada.com/chart"]);
});

test("a malformed targets file leaves card and program targets intact", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const targets = watchTargets(chartRoot("{ not json"), { render: [] });
  assert.deepEqual(targets.map((t) => [t.kind, t.id]), CARD_AND_PROGRAM);
  assert.equal(warn.mock.callCount(), 1);
});

test("a chart entry without pages is skipped with a warning", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const root = chartRoot(JSON.stringify({ "global/programs/nopages": { name: "No pages" }, "global/programs/aeroplan": GOOD_ENTRY }));
  const targets = watchTargets(root, { render: [] });
  assert.deepEqual(targets.filter((t) => t.kind === "chart").map((t) => t.id), ["global/award-charts/aeroplan"]);
  assert.equal(warn.mock.callCount(), 1);
});

test("an official PDF chart page is watched like an HTML one", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const root = chartRoot(JSON.stringify({
    "global/programs/aeroplan": { name: "Aeroplan", pages: [{ url: "https://www.aircanada.com/chart.pdf", kind: "official-page", render: false }, GOOD_ENTRY.pages[0]] },
  }));
  const charts = watchTargets(root, { render: [] }).filter((t) => t.kind === "chart");
  assert.deepEqual(charts.map((t) => t.url), ["https://www.aircanada.com/chart.pdf", "https://www.aircanada.com/chart"]);
  assert.equal(warn.mock.callCount(), 0);
});

const blog = (n: number) => ({ url: `https://blog${n}.example/aeroplan`, kind: "blog", render: false });

test("a chart with no official page watches at most two blog pages, in the file's order, as secondary", () => {
  const root = chartRoot(JSON.stringify({
    "global/programs/aeroplan": { name: "Aeroplan", pages: [{ url: "https://forum.example/aeroplan", kind: "forum", render: false }, blog(1), blog(2), blog(3)] },
  }));
  const charts = watchTargets(root, { render: [] }).filter((t) => t.kind === "chart");
  assert.deepEqual(charts.map((t) => [t.url, t.secondary]), [["https://blog1.example/aeroplan", true], ["https://blog2.example/aeroplan", true]]);
});

test("a chart with an official HTML page watches no blog pages", () => {
  const root = chartRoot(JSON.stringify({ "global/programs/aeroplan": { name: "Aeroplan", pages: [blog(1), GOOD_ENTRY.pages[0], blog(2)] } }));
  const charts = watchTargets(root, { render: [] }).filter((t) => t.kind === "chart");
  assert.deepEqual(charts.map((t) => [t.url, t.secondary]), [["https://www.aircanada.com/chart", undefined]]);
});

test("a chart whose only official page is a PDF watches the PDF and no blog pages", () => {
  const root = chartRoot(JSON.stringify({
    "global/programs/aeroplan": { name: "Aeroplan", pages: [{ url: "https://www.aircanada.com/chart.pdf", kind: "official-page", render: false }, blog(1)] },
  }));
  const charts = watchTargets(root, { render: [] }).filter((t) => t.kind === "chart");
  assert.deepEqual(charts.map((t) => t.url), ["https://www.aircanada.com/chart.pdf"]);
});

test("a target load is complete when every chart entry could be read", () => {
  const load = loadWatchTargets(chartRoot(JSON.stringify({ "global/programs/aeroplan": GOOD_ENTRY })), { render: [] });
  assert.equal(load.complete, true);
});

test("a malformed targets file makes the target load incomplete", (t) => {
  t.mock.method(console, "warn", () => {});
  assert.equal(loadWatchTargets(chartRoot("{ not json"), { render: [] }).complete, false);
});

test("a chart entry without pages makes the target load incomplete", (t) => {
  t.mock.method(console, "warn", () => {});
  const root = chartRoot(JSON.stringify({ "global/programs/nopages": { name: "No pages" }, "global/programs/aeroplan": GOOD_ENTRY }));
  assert.equal(loadWatchTargets(root, { render: [] }).complete, false);
});

test("the pages of a chart whose data file is missing are kept, not watched", () => {
  const root = chartRoot(JSON.stringify({ "global/programs/no-chart-yet": { name: "Later", pages: [{ url: "https://later.example/chart", kind: "official-page", render: false }] } }));
  const load = loadWatchTargets(root, { render: [] });
  assert.equal(load.complete, true);
  assert.deepEqual([...load.keep], ["https://later.example/chart"]);
  assert.ok(!load.targets.some((t) => t.url === "https://later.example/chart"));
});

const PROGRAM_HOST_SKIP = { host: "global.americanexpress.com", reason: "the host resets every non-browser connection", since: "2026-12-09" };

test("a page on a host in the skip list is not watched, and is listed with the reason", () => {
  const load = loadWatchTargets(fixtureRoot(), { render: [], skip: [PROGRAM_HOST_SKIP] });
  assert.deepEqual(load.targets.map((t) => t.url), ["https://www.americanexpress.com/gold/", "https://www.americanexpress.com/gold-terms/"]);
  assert.deepEqual(load.skipped.map((s) => [s.target.id, s.target.url, s.skip.reason]), [["us/programs/amex-mr", "https://global.americanexpress.com/rewards", "the host resets every non-browser connection"]]);
});

test("a page named by URL in the skip list is not watched; the host's other pages are", () => {
  const skip = [{ url: "https://www.americanexpress.com/gold-terms/", reason: "the terms page is a blank form", since: "2026-12-09" }];
  const load = loadWatchTargets(fixtureRoot(), { render: [], skip });
  assert.deepEqual(load.targets.map((t) => t.url), ["https://www.americanexpress.com/gold/", "https://global.americanexpress.com/rewards"]);
  assert.deepEqual(load.skipped.map((s) => s.target.url), ["https://www.americanexpress.com/gold-terms/"]);
});

test("a skip entry without a host or a URL, or without a reason, is refused", () => {
  assert.throws(() => loadWatchTargets(fixtureRoot(), { render: [], skip: [{ reason: "blocked", since: "2026-12-09" }] }), /skip entry needs a host or a url/);
  assert.throws(() => loadWatchTargets(fixtureRoot(), { render: [], skip: [{ host: "www.americanexpress.com", reason: "", since: "2026-12-09" }] }), /www\.americanexpress\.com.*reason/);
});

test("the repo's skip list stops watching united.com and thankyou.com but keeps the programs' links", () => {
  const root = join(import.meta.dirname, "../..");
  const hosts = JSON.parse(readFileSync(join(root, "watch/hosts.json"), "utf-8")) as HostsConfig;
  const load = loadWatchTargets(root, hosts);
  const hostsOf = (urls: string[]) => urls.map((u) => new URL(u).host);
  assert.ok(!hostsOf(load.targets.map((t) => t.url)).some((h) => h === "www.united.com" || h === "www.thankyou.com"));
  const skippedOn = (host: string) => load.skipped.filter((s) => new URL(s.target.url).host === host).map((s) => s.target.id);
  assert.deepEqual([...skippedOn("www.united.com"), ...skippedOn("www.thankyou.com")].sort(), ["global/programs/united-mileageplus", "us/programs/citi-thankyou"]);
});

test("the repo's skip list stops watching Amex and Bank of America's personal-card site, but not its business-card site", () => {
  const root = join(import.meta.dirname, "../..");
  const hosts = JSON.parse(readFileSync(join(root, "watch/hosts.json"), "utf-8")) as HostsConfig;
  const load = loadWatchTargets(root, hosts);
  const watchedHosts = new Set(load.targets.map((t) => new URL(t.url).host));
  assert.ok(!watchedHosts.has("www.americanexpress.com"));
  assert.ok(!watchedHosts.has("www.bankofamerica.com"));
  assert.ok(watchedHosts.has("business.bankofamerica.com"));
  const skippedIds = load.skipped.map((s) => s.target.id);
  assert.ok(skippedIds.includes("us/cards/amex/gold"));
  assert.ok(skippedIds.includes("us/cards/bank-of-america/atmos-rewards-ascent"));
});

test("the repo renders Citi's card pages, which fill in their offers by script", () => {
  const root = join(import.meta.dirname, "../..");
  const hosts = JSON.parse(readFileSync(join(root, "watch/hosts.json"), "utf-8")) as HostsConfig;
  const strataElite = loadWatchTargets(root, hosts).targets.find((t) => t.id === "us/cards/citi/strata-elite");
  assert.equal(strataElite?.render, true);
});

test("the repo's skip list passes over one blocked Ethiopian page but keeps its chart page, and ANA keeps a watched page", () => {
  const root = join(import.meta.dirname, "../..");
  const hosts = JSON.parse(readFileSync(join(root, "watch/hosts.json"), "utf-8")) as HostsConfig;
  const load = loadWatchTargets(root, hosts);
  const watchedUrls = new Set(load.targets.map((t) => t.url));
  assert.ok(!watchedUrls.has("https://shebamiles.ethiopianairlines.com/miles/spend-miles"));
  assert.ok(watchedUrls.has("https://shebamiles.ethiopianairlines.com/spend-miles/star-alliance-award-chart"));
  assert.ok(!load.targets.some((t) => new URL(t.url).host === "www.ana.co.jp"));
  assert.ok(load.targets.some((t) => t.id === "global/award-charts/ana-mileage-club" || t.url.includes("ana-mileage-club")));
});
