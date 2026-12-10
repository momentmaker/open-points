import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../lib/data.js";
import { fieldAnchor, schemaDocs, schemaLevels, typeText, type SchemaField } from "./schema-ref.js";

const SCHEMA_DIR = join(REPO_ROOT, "schema", "v0");
const COMMON = "common.schema.json#/$defs/";
const defs: Record<string, unknown> = {
  [`${COMMON}money`]: { type: "object", required: ["amount"], properties: { amount: { type: "integer" } } },
  [`${COMMON}fullDate`]: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
  [`${COMMON}slug`]: { type: "string", pattern: "^[a-z]+$" },
  [`${COMMON}none`]: { const: "none" },
  [`${COMMON}optionalUrl`]: { anyOf: [{ $ref: "#/$defs/url" }, { type: "null" }] },
  [`${COMMON}url`]: { type: "string", pattern: "^https?://" },
  "#/$defs/url": { type: "string", pattern: "^https?://" },
  "#/$defs/level": { enum: ["none", "low", "high", null] },
  "#/$defs/dateRange": { oneOf: [{ type: "object", properties: { start: { type: "string" } } }, { type: "object", properties: { end: { type: "string" } } }] },
};
defs["#/$defs/url"] = defs[`${COMMON}url`];

test("typeText names plain types and bounds", () => {
  assert.equal(typeText({ type: "string", minLength: 1 }, defs), "string");
  assert.equal(typeText({ type: "integer", minimum: 0 }, defs), "integer ≥ 0");
  assert.equal(typeText({ type: "number", exclusiveMinimum: 0 }, defs), "number > 0");
  assert.equal(typeText({ type: "number", minimum: -90, maximum: 90 }, defs), "number ≥ -90 and ≤ 90");
  assert.equal(typeText({ type: "boolean" }, defs), "boolean");
  assert.equal(typeText({ const: true }, defs), "true");
  assert.equal(typeText({ type: "object" }, defs), "object");
});

test("typeText reads references into common by their shared names", () => {
  assert.equal(typeText({ $ref: `${COMMON}money` }, defs), "money");
  assert.equal(typeText({ $ref: `${COMMON}fullDate` }, defs), "date (YYYY-MM-DD)");
  assert.equal(typeText({ $ref: `${COMMON}none` }, defs), '"none"');
  assert.equal(typeText({ $ref: `${COMMON}optionalUrl` }, defs), "URL or null");
});

test("typeText puts null last and joins alternatives", () => {
  assert.equal(typeText({ anyOf: [{ type: "null" }, { type: "integer", minimum: 0 }] }, defs), "integer ≥ 0 or null");
  assert.equal(typeText({ type: ["boolean", "null"] }, defs), "boolean or null");
  assert.equal(typeText({ anyOf: [{ $ref: `${COMMON}slug` }, { $ref: `${COMMON}none` }, { type: "null" }] }, defs), 'slug, "none" or null');
});

test("typeText lists enum values, with null last", () => {
  assert.equal(typeText({ enum: ["a", "b"] }, defs), "one of: a, b");
  assert.equal(typeText({ enum: ["credit", "charge", null] }, defs), "one of: credit, charge or null");
  assert.equal(typeText({ $ref: "#/$defs/level" }, defs), "one of: none, low, high or null");
});

test("typeText reads lists and maps", () => {
  assert.equal(typeText({ type: "array", items: { type: "string" } }, defs), "list of string");
  assert.equal(typeText({ type: "array", minItems: 1, items: { $ref: `${COMMON}money` } }, defs), "non-empty list of money");
  assert.equal(typeText({ type: "array", items: { type: "array", items: { type: "integer" } } }, defs), "list of list of integer");
  assert.equal(typeText({ type: "array", items: { enum: ["a", "b"] } }, defs), "list of (one of: a, b)");
  assert.equal(typeText({ type: "object", propertyNames: { $ref: `${COMMON}slug` }, additionalProperties: { $ref: `${COMMON}money` } }, defs), "map of slug to money");
});

test("typeText parenthesizes a map key that is itself a choice", () => {
  assert.equal(typeText({ type: "object", propertyNames: { enum: ["a", "b"] }, additionalProperties: { type: "string" } }, defs), "map of (one of: a, b) to string");
});

test("typeText names a local object definition by its name", () => {
  assert.equal(typeText({ $ref: "#/$defs/dateRange" }, defs), "date range");
  assert.equal(typeText({ type: "array", items: { $ref: "#/$defs/dateRange" } }, defs), "list of date range");
});

test("typeText fails on a reference it cannot resolve", () => {
  assert.throws(() => typeText({ $ref: "#/$defs/missing" }, defs), /#\/\$defs\/missing/);
});

const docs = schemaDocs(SCHEMA_DIR);
const byKind = (kind: string) => docs.find((d) => d.kind === kind)!;
const flat = (fields: SchemaField[]): SchemaField[] => fields.flatMap((f) => [f, ...flat(f.children)]);
const field = (kind: string, path: string) => flat(byKind(kind).fields).find((f) => f.path === path)!;

test("schemaDocs yields one doc for every schema file except the per-kind wrappers", () => {
  const files = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".json"));
  const wrappers = files.filter((f) => !f.includes(".state.") && existsSync(join(SCHEMA_DIR, f.replace(".schema.json", ".state.schema.json"))));
  assert.ok(wrappers.length > 0);
  assert.deepEqual(docs.map((d) => d.file).sort(), files.filter((f) => !wrappers.includes(f)).sort());
  assert.equal(new Set(docs.map((d) => d.kind)).size, docs.length);
});

test("schemaDocs names the kinds and links the raw files", () => {
  assert.deepEqual(docs.filter((d) => d.group === "entity").map((d) => d.kind), ["alliance", "award-chart", "card", "carrier", "hotel-chart", "issuer", "program", "rule", "transfer"]);
  assert.equal(byKind("card").title, "Card");
  assert.equal(byKind("award-chart").title, "Award chart");
  assert.equal(byKind("card").githubUrl, "https://github.com/momentmaker/open-points/blob/main/schema/v0/card.state.schema.json");
});

test("schemaDocs resolves every reference, leaving no raw schema text", () => {
  for (const doc of docs) {
    for (const f of flat(doc.fields)) {
      for (const text of [f.name, f.path, f.type]) {
        assert.doesNotMatch(text, /\[object Object\]|[{}]|\$ref|undefined/, `${doc.kind} ${f.path}: ${text}`);
      }
      assert.doesNotMatch(f.description ?? "", /\[object Object\]|\$ref|undefined/, `${doc.kind} ${f.path}`);
      assert.ok(f.type.length > 0, `${doc.kind} ${f.path} has no type`);
    }
  }
});

test("schemaDocs keeps field paths unique inside a schema", () => {
  for (const doc of docs) {
    const paths = flat(doc.fields).map((f) => f.path);
    assert.equal(new Set(paths).size, paths.length, doc.kind);
  }
});

test("schemaDocs reads a card's fields, required flags and nesting", () => {
  assert.equal(field("card", "network").type, "one of: visa, mastercard, amex, discover, jcb, diners");
  assert.deepEqual(field("card", "network").values, ["visa", "mastercard", "amex", "discover", "jcb", "diners"]);
  assert.equal(field("card", "network").required, "always");
  assert.equal(field("card", "name").type, "name by language");
  assert.equal(field("card", "fx_fee_bps").type, "integer ≥ 0 or null");
  assert.equal(field("card", "card_type").type, "one of: credit, charge or null");
  assert.equal(field("card", "requires_local_credit_history").type, "boolean or null");
  assert.equal(field("card", "annual_fee").type, "annual fee or null");
  assert.equal(field("card", "annual_fee.amount").type, "integer ≥ 0");
  assert.equal(field("card", "earn").type, "map of slug to earn or null");
  assert.equal(field("card", "earn.<key>.per").type, "money");
  assert.equal(field("card", "earn.<key>.cap.period").type, "one of: month, quarter, year, cardmember-year");
  assert.equal(field("card", "links.terms").type, "URL or null");
  assert.equal(field("card", "links.official").required, "always");
});

test("schemaDocs reads list items and variants", () => {
  assert.equal(field("award-chart", "tables").type, "non-empty list of table or null");
  assert.ok(field("award-chart", "tables[].rows"));
  const kind = field("award-chart", "unit.kind");
  assert.equal(kind.type, '"points", "currency" or "named"');
  assert.equal(kind.required, "always");
  assert.equal(field("award-chart", "unit.currency").required, "some");
  assert.equal(field("award-chart", "unit.currency").requiredWhen, "When kind is currency");
  assert.equal(field("award-chart", "unit.name").requiredWhen, "When kind is named");
});

test("schemaDocs documents the timeline envelope and the shared definitions", () => {
  const timeline = byKind("timeline");
  assert.equal(timeline.group, "shared");
  assert.equal(field("timeline", "events[].audience").type, "one of: new, existing, all");
  assert.equal(field("timeline", "events[].changes[].op").type, '"set", "add" or "remove"');
  assert.equal(field("timeline", "events[].changes[].from").requiredWhen, "When op is set or remove");
  assert.equal(field("timeline", "events[].changes[].to").requiredWhen, "When op is set or add");
  const common = byKind("common");
  assert.ok(common.fields.every((f) => f.required === "never"));
  assert.equal(common.fields.find((f) => f.name === "fullDate")!.type, "date (YYYY-MM-DD)");
  assert.match(common.fields.find((f) => f.name === "fullDate")!.description!, /\^\[0-9\]\{4\}/);
  assert.ok(common.fields.find((f) => f.name === "money")!.children.some((c) => c.name === "currency"));
});

test("schemaDocs covers the standalone files too", () => {
  assert.equal(byKind("transfer-bonus").group, "record");
  assert.equal(field("transfer-bonus", "percent").type, "number > 0");
  assert.equal(field("airports", "airports[].lat").type, "number ≥ -90 and ≤ 90");
});

test("fieldAnchor makes a safe, readable id from a path", () => {
  assert.equal(fieldAnchor("earn.<key>.cap.period"), "earn-key-cap-period");
  assert.equal(fieldAnchor("events[].changes[].op"), "events-list-changes-list-op");
  assert.equal(fieldAnchor("$schema"), "schema");
});

test("schemaLevels gives one table per object level, each with its own anchor", () => {
  const levels = schemaLevels(byKind("card"));
  assert.equal(levels[0]!.path, null);
  assert.ok(levels.some((l) => l.path === "earn.<key>"));
  assert.ok(levels.some((l) => l.path === "earn.<key>.cap"));
  for (const doc of docs) {
    const anchors = flat(doc.fields).map((f) => fieldAnchor(f.path));
    assert.equal(new Set(anchors).size, anchors.length, doc.kind);
    const tables = schemaLevels(doc).map((l) => l.path);
    assert.equal(new Set(tables).size, tables.length, doc.kind);
  }
});

test("schemaDocs never calls a conditionally required field plain optional", () => {
  const rewards = flat(byKind("card").fields).filter((f) => f.path.includes("rewards[]."));
  assert.ok(rewards.length > 0);
  const named = (name: string) => rewards.find((f) => f.name === name)!;
  assert.equal(named("points").requiredWhen, "When type is points");
  assert.equal(named("amount").requiredWhen, "When type is statement-credit");
  assert.equal(named("type").required, "always");
  const optional = flat(byKind("card").fields).filter((f) => f.required === "never");
  assert.ok(optional.length > 0);
  for (const f of optional) assert.equal(f.requiredWhen, null);
  for (const doc of docs) for (const f of flat(doc.fields)) if (f.required === "some") assert.match(f.requiredWhen ?? "", /^(When \S+ is .+|In some variants)$/, `${doc.kind} ${f.path}`);
});

test("a rule's params list the shape each rule type takes", () => {
  const params = field("rule", "params");
  assert.equal(params.type, "object");
  assert.deepEqual(params.conditions, [
    { when: "When type is new-account-limit", type: "new account limit" },
    { when: "When type is holding-limit", type: "holding limit" },
    { when: "When type is bonus-lookback", type: "bonus lookback" },
    { when: "When type is exclusive-holding", type: "exclusive holding" },
    { when: "When type is discretionary", type: "empty object" },
  ]);
});

test("a rule's params fields are documented, each required for the rule types that have it", () => {
  assert.equal(field("rule", "params.max_existing").type, "integer ≥ 0");
  assert.equal(field("rule", "params.max_existing").requiredWhen, "When type is new-account-limit or holding-limit");
  assert.equal(field("rule", "params.window").requiredWhen, "When type is new-account-limit");
  assert.equal(field("rule", "params.lookback").type, 'window or "lifetime"');
  assert.equal(field("rule", "params.lookback").requiredWhen, "When type is bonus-lookback");
  assert.equal(field("rule", "params.trigger").type, "one of: bonus-received, opened, held");
  assert.equal(field("rule", "params.while_holding").requiredWhen, "When type is exclusive-holding");
  assert.equal(field("rule", "params.counts").requiredWhen, "When type is new-account-limit or holding-limit");
  assert.equal(field("rule", "params.counts.issuers").requiredWhen, "When type is new-account-limit");
  assert.equal(field("rule", "params.counts.segments").required, "always");
  assert.ok(field("rule", "params.on.cards"));
});

test("award chart fields that are null unless the pricing is a chart say so", () => {
  assert.deepEqual(field("award-chart", "tables").conditions, [
    { when: "When pricing is chart", type: "non-empty list of table" },
    { when: "When pricing is dynamic or unknown", type: "null" },
  ]);
  assert.deepEqual(field("award-chart", "zones").conditions, [{ when: "When pricing is dynamic or unknown", type: "null" }]);
  assert.deepEqual(field("award-chart", "distance_basis").conditions, [
    { when: "When pricing is chart", type: "one of: trip, segment" },
    { when: "When pricing is dynamic or unknown", type: "null" },
  ]);
  assert.deepEqual(field("award-chart", "dynamic").conditions, [{ when: "When pricing is chart or unknown", type: "null" }]);
});

test("a credit's every_years, a program's operator and a source's quote carry their conditions", () => {
  assert.deepEqual(field("card", "credits.<key>.every_years").conditions, [
    { when: "When frequency is every-n-years", type: "integer ≥ 2" },
    { when: "When frequency is monthly, quarterly, semiannual or annual", type: "null" },
  ]);
  assert.deepEqual(field("program", "operator").conditions, [
    { when: "When type is airline", type: "id" },
    { when: "When type is bank, hotel or retail", type: '"none"' },
  ]);
  assert.deepEqual(byKind("common").fields.find((f) => f.name === "source")!.children.find((f) => f.name === "quote")!.conditions, [
    { when: "When type is secondary", type: "null" },
  ]);
  assert.deepEqual(field("card", "network").conditions, []);
});

test("fields always required inside an object stay required when a condition swaps the whole object for a non-object", () => {
  for (const path of ["business.reports_to_personal_credit", "business.personal_guarantee", "business.sole_proprietor_ok"]) {
    assert.equal(field("card", path).required, "always", `card ${path}`);
  }
  for (const path of ["bookable.default", "bookable.include", "bookable.exclude"]) {
    assert.equal(field("program", path).required, "always", `program ${path}`);
  }
  assert.equal(field("rule", "params.max_existing").requiredWhen, "When type is new-account-limit or holding-limit");
});
