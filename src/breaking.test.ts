import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareTrees, parseKindByFolder, reportText, treeFrom, type BreakingReport, type Tree } from "./breaking.js";

const COMMON = "schema/v0/common.schema.json";
const STATE = "schema/v0/thing.state.schema.json";
const CARD = "us/cards/bank/card";
const PROGRAM = "global/programs/miles";

type Json = Record<string, any>;

function commonSchema(): Json {
  return {
    $id: "common.schema.json",
    $defs: {
      id: { type: "string", pattern: "^(global|[a-z]{2})(/[a-z0-9][a-z0-9-]*)+$" },
      slug: { type: "string", pattern: "^[a-z0-9][a-z0-9-]*$" },
      code: { type: "string", pattern: "^[A-Z]{3}$" },
      none: { const: "none" },
    },
  };
}

function stateSchema(): Json {
  return {
    $id: "thing.state.schema.json",
    type: "object",
    required: ["name", "status", "fee"],
    properties: {
      name: { type: "string", minLength: 1 },
      status: { enum: ["active", "closed", null] },
      kind: { const: "thing" },
      fee: { anyOf: [{ type: "integer", minimum: 0, maximum: 1000 }, { type: "null" }] },
      parent: { anyOf: [{ $ref: "common.schema.json#/$defs/id" }, { $ref: "common.schema.json#/$defs/none" }] },
      code: { $ref: "common.schema.json#/$defs/slug" },
      tags: { type: "array", items: { type: "string" } },
      extra: { type: ["string", "null"] },
      choice: { oneOf: [{ type: "string" }, { type: "integer" }] },
      segment: { enum: ["personal", "business"] },
      business: { type: ["object", "null"] },
    },
    additionalProperties: false,
    allOf: [
      {
        if: { properties: { segment: { const: "personal" } }, required: ["segment"] },
        then: { properties: { business: { type: "null" } } },
        else: { properties: { business: { type: ["object", "null"] } } },
      },
    ],
    $defs: {
      money: {
        type: "object",
        properties: { amount: { type: "integer" } },
      },
    },
  };
}

function baseTree(): Tree {
  return {
    schemas: { [COMMON]: commonSchema(), [STATE]: stateSchema() },
    ids: new Set([CARD, PROGRAM]),
    redirects: {},
    folders: { cards: "card", programs: "program" },
    pathRule: "export function kindOfId(id) { return id.split(\"/\")[1]; }",
    dataFiles: new Map([
      [`data/${CARD}.json`, "hash-card"],
      [`data/${PROGRAM}.json`, "hash-program"],
    ]),
  };
}

function changed(edit: (tree: Tree & { schemas: Record<string, Json> }) => void): Tree {
  const tree = baseTree() as Tree & { schemas: Record<string, Json> };
  edit(tree);
  return tree;
}

function withData(tree: Tree, files: Record<string, string>): Tree {
  const dataFiles = new Map(tree.dataFiles);
  for (const [path, hash] of Object.entries(files)) dataFiles.set(path, hash);
  const ids = new Set([...dataFiles.keys()].map((path) => path.slice("data/".length, -".json".length)));
  return { ...tree, dataFiles, ids };
}

function withoutData(tree: Tree, ...ids: string[]): Tree {
  const dataFiles = new Map(tree.dataFiles);
  for (const id of ids) dataFiles.delete(`data/${id}.json`);
  return { ...tree, dataFiles, ids: new Set([...tree.ids].filter((id) => !ids.includes(id))) };
}

function compare(after: Tree, previous = "1.0.0"): BreakingReport {
  return compareTrees(baseTree(), after, previous);
}

function assertChange(report: BreakingReport, pointer: string, minimum: string, what?: RegExp) {
  const match = report.changes.find((c) => c.pointer === pointer && (what === undefined || what.test(c.what)));
  assert.ok(match, `no change at ${pointer}${what ? ` matching ${what}` : ""}; got ${JSON.stringify(report.changes, null, 2)}`);
  assert.equal(match.minimum, minimum, `${pointer}: ${match.what}`);
}

const P = `${STATE}#/properties`;

test("an entity id removed without a redirect is breaking", () => {
  const report = compare(withoutData(baseTree(), CARD));
  assertChange(report, `data/${CARD}.json`, "major", /id removed/);
  assert.equal(report.minimum, "major");
});

test("an entity id removed with a redirect to a missing id is breaking", () => {
  const after = { ...withoutData(baseTree(), CARD), redirects: { [CARD]: "us/cards/bank/nowhere" } };
  assert.equal(compare(after).minimum, "major");
});

test("an entity id removed with a redirect to an existing id is data only", () => {
  const moved = withData(withoutData(baseTree(), CARD), { "data/us/cards/bank/card-new.json": "hash-card" });
  const report = compare({ ...moved, redirects: { [CARD]: "us/cards/bank/card-new" } });
  assertChange(report, `data/${CARD}.json`, "patch", /redirected/);
  assert.equal(report.minimum, "patch");
});

test("a redirect removed is breaking", () => {
  const before = { ...baseTree(), redirects: { "us/cards/bank/old": CARD } };
  const report = compareTrees(before, baseTree(), "1.0.0");
  assertChange(report, "redirects.json#/us~1cards~1bank~1old", "major", /redirect removed/);
});

test("a redirect retargeted to follow its target's own move is data only", () => {
  const before = { ...baseTree(), redirects: { "us/cards/bank/old": CARD } };
  const moved = withData(withoutData(baseTree(), CARD), { "data/us/cards/bank/card-new.json": "hash-card" });
  const after = { ...moved, redirects: { [CARD]: "us/cards/bank/card-new", "us/cards/bank/old": "us/cards/bank/card-new" } };
  assert.equal(compareTrees(before, after, "1.0.0").minimum, "patch");
});

test("a redirect retargeted elsewhere is breaking", () => {
  const before = { ...baseTree(), redirects: { "us/cards/bank/old": CARD } };
  const after = { ...baseTree(), redirects: { "us/cards/bank/old": PROGRAM } };
  assertChange(compareTrees(before, after, "1.0.0"), "redirects.json#/us~1cards~1bank~1old", "major", /target changed/);
});

test("every move and redirect change carries its old and new id for the release notes", () => {
  const before = { ...baseTree(), redirects: { "us/cards/bank/old": CARD, "us/cards/bank/gone": PROGRAM } };
  const moved = withData(withoutData(baseTree(), CARD), { "data/us/cards/bank/card-new.json": "hash-card" });
  const after = {
    ...moved,
    redirects: { [CARD]: "us/cards/bank/card-new", "us/cards/bank/old": "us/cards/bank/card-new", "us/cards/bank/stray": PROGRAM },
  };
  const redirects = compareTrees(before, after, "1.0.0").changes.flatMap((c) => (c.redirect ? [c.redirect] : []));
  assert.deepEqual(redirects, [
    { from: CARD, to: "us/cards/bank/card-new", kind: "moved" },
    { from: "us/cards/bank/gone", to: null, kind: "removed" },
    { from: "us/cards/bank/old", to: "us/cards/bank/card-new", kind: "retargeted" },
    { from: "us/cards/bank/stray", to: PROGRAM, kind: "added" },
  ]);
});

test("a moved id's new file is reported as the move, not as an entity added", () => {
  const moved = withData(withoutData(baseTree(), CARD), { "data/us/cards/bank/card-new.json": "hash-card", "data/us/cards/bank/fresh.json": "hash-fresh" });
  const report = compare({ ...moved, redirects: { [CARD]: "us/cards/bank/card-new" } });
  assertChange(report, "data/", "patch", /^1 entity added$/);
});

test("an id removed without a valid redirect carries no move", () => {
  const after = { ...withoutData(baseTree(), CARD), redirects: { [CARD]: "us/cards/bank/nowhere" } };
  assert.ok(compare(after).changes.every((c) => c.redirect === undefined));
});

test("a schema file removed is breaking", () => {
  const report = compare(changed((t) => delete t.schemas[STATE]));
  assertChange(report, STATE, "major", /schema file removed/);
});

test("a property removed from a schema is breaking", () => {
  const report = compare(changed((t) => delete t.schemas[STATE].properties.extra));
  assertChange(report, `${P}/extra`, "major", /property removed/);
});

test("a $defs entry removed is breaking", () => {
  const report = compare(changed((t) => delete t.schemas[COMMON].$defs.code));
  assertChange(report, `${COMMON}#/$defs/code`, "major", /removed/);
});

test("an existing property added to required is breaking", () => {
  const report = compare(changed((t) => t.schemas[STATE].required.push("extra")));
  assertChange(report, `${STATE}#/required`, "major", /"extra" added to required/);
});

test("a new property added as required is a minor change", () => {
  const report = compare(
    changed((t) => {
      t.schemas[STATE].properties.added = { type: ["string", "null"] };
      t.schemas[STATE].required.push("added");
    }),
  );
  assertChange(report, `${STATE}#/required`, "minor", /new required property "added"/);
  assert.equal(report.minimum, "minor");
});

function requiring(edit: (state: Json) => void): BreakingReport {
  return compare(changed((t) => edit(t.schemas[STATE])));
}

test("an existing optional property required by a then branch is breaking", () => {
  const report = requiring((state) => {
    state.allOf[0].then.properties.extra = { type: ["string", "null"] };
    state.allOf[0].then.required = ["extra"];
  });
  assertChange(report, `${STATE}#/allOf/0/then/required`, "major", /new required property "extra"/);
});

function withBranchRef(branch: (state: Json) => void, extra: Json): Tree {
  return changed((t) => {
    t.schemas[STATE].$defs.extra = extra;
    branch(t.schemas[STATE]);
  });
}

const CLOSED_EXTRA = { type: "object", additionalProperties: false, properties: { note: { type: "string" } } };
const CLOSED_EXTRA_REQUIRING = { type: "object", additionalProperties: false, properties: { note: { type: "string" }, added: { type: "string" } }, required: ["added"] };

test("a new required property on a closed definition a then branch reaches through $ref is a minor change", () => {
  const branch = (state: Json) => (state.allOf[0].then = { properties: { business: { $ref: "#/$defs/extra" } } });
  const report = compareTrees(withBranchRef(branch, CLOSED_EXTRA), withBranchRef(branch, CLOSED_EXTRA_REQUIRING), "1.0.0");
  assertChange(report, `${STATE}#/$defs/extra/required`, "minor", /new required property "added"/);
  assert.equal(report.minimum, "minor");
});

test("a new required property on a closed definition an allOf entry reaches through $ref is a minor change", () => {
  const branch = (state: Json) => state.allOf.push({ properties: { business: { anyOf: [{ $ref: "#/$defs/extra" }, { type: "null" }] } } });
  const report = compareTrees(withBranchRef(branch, CLOSED_EXTRA), withBranchRef(branch, CLOSED_EXTRA_REQUIRING), "1.0.0");
  assertChange(report, `${STATE}#/$defs/extra/required`, "minor", /new required property "added"/);
});

test("a new required property on a closed definition an if condition reaches through $ref is breaking, since data can switch branches", () => {
  const branch = (state: Json) => (state.allOf[0].if = { properties: { business: { $ref: "#/$defs/extra" } }, required: ["business"] });
  const report = compareTrees(withBranchRef(branch, CLOSED_EXTRA), withBranchRef(branch, CLOSED_EXTRA_REQUIRING), "1.0.0");
  assertChange(report, `${STATE}#/$defs/extra/required`, "major", /new required property "added"/);
});

test("a new required property on a closed definition a not reaches through $ref is breaking", () => {
  const branch = (state: Json) => (state.properties.business = { not: { $ref: "#/$defs/extra" } });
  const report = compareTrees(withBranchRef(branch, CLOSED_EXTRA), withBranchRef(branch, CLOSED_EXTRA_REQUIRING), "1.0.0");
  assertChange(report, `${STATE}#/$defs/extra/required`, "major", /new required property "added"/);
});

test("a new required, nullable field on the real card business definition, reached from an else branch, is a minor change", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "schema", "v0");
  const schemas = (): Record<string, Json> =>
    Object.fromEntries(readdirSync(dir).map((file) => [`schema/v0/${file}`, JSON.parse(readFileSync(join(dir, file), "utf-8"))]));
  const after = schemas();
  const business = after["schema/v0/card.state.schema.json"].$defs.business;
  business.properties.new_field = { type: ["boolean", "null"] };
  business.required.push("new_field");
  const report = compareTrees({ ...baseTree(), schemas: schemas() }, { ...baseTree(), schemas: after }, "1.0.0");
  assert.deepEqual(report.changes, [{ pointer: "schema/v0/card.state.schema.json#/$defs/business/required", what: 'new required property "new_field"', minimum: "minor" }]);
});

test("an overlay requiring a property of its $ref base is breaking", () => {
  const OVERLAY = "schema/v0/thing.schema.json";
  const overlay = (extra: Json) =>
    changed((t) => (t.schemas[OVERLAY] = { $ref: "thing.state.schema.json", properties: { name: { type: "string" } }, ...extra }));
  const report = compareTrees(overlay({}), overlay({ properties: { name: { type: "string" }, extra: { type: "string" } }, required: ["extra"] }), "1.0.0");
  assertChange(report, `${OVERLAY}#/required`, "major", /new required property "extra"/);
});

test("a new required property on an open object is breaking", () => {
  const report = requiring((state) => {
    state.$defs.money.properties.note = { type: "string" };
    state.$defs.money.required = ["note"];
  });
  assertChange(report, `${STATE}#/$defs/money/required`, "major", /new required property "note"/);
});

test("a new required, nullable field on the real card state schema is a minor change", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "schema", "v0");
  const schemas = (): Record<string, Json> =>
    Object.fromEntries(readdirSync(dir).map((file) => [`schema/v0/${file}`, JSON.parse(readFileSync(join(dir, file), "utf-8"))]));
  const after = schemas();
  const card = after["schema/v0/card.state.schema.json"];
  card.properties.new_field = { type: ["string", "null"] };
  card.required.push("new_field");
  const report = compareTrees({ ...baseTree(), schemas: schemas() }, { ...baseTree(), schemas: after }, "1.0.0");
  assert.deepEqual(report.changes, [{ pointer: "schema/v0/card.state.schema.json#/required", what: 'new required property "new_field"', minimum: "minor" }]);
});

test("a name required without a property schema is breaking", () => {
  const report = compare(changed((t) => t.schemas[STATE].required.push("ghost")));
  assertChange(report, `${STATE}#/required`, "major", /"ghost" added to required without a property schema/);
});

test("a schema given to a property that was already required is breaking", () => {
  const requireNote = (t: Tree & { schemas: Record<string, Json> }) => (t.schemas[STATE].$defs.money.required = ["amount", "note"]);
  const after = changed((t) => {
    requireNote(t);
    t.schemas[STATE].$defs.money.properties.note = { type: "string" };
  });
  const report = compareTrees(changed(requireNote), after, "1.0.0");
  assertChange(report, `${STATE}#/$defs/money/properties/note`, "major", /already required/);
});

test("an anyOf member removed is breaking", () => {
  const report = compare(changed((t) => t.schemas[STATE].properties.parent.anyOf.pop()));
  assertChange(report, `${P}/parent/anyOf`, "major", /member removed/);
});

test("a oneOf member removed is breaking", () => {
  const report = compare(changed((t) => t.schemas[STATE].properties.choice.oneOf.pop()));
  assertChange(report, `${P}/choice/oneOf`, "major", /member removed/);
});

test("an enum value removed is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.status.enum = ["active", null])));
  assertChange(report, `${P}/status/enum`, "major", /"closed" removed/);
});

test("a const changed is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.kind.const = "other")));
  assertChange(report, `${P}/kind/const`, "major", /const changed/);
});

test("null no longer allowed by a type array is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.extra.type = ["string"])));
  assertChange(report, `${P}/extra/type`, "major", /null no longer allowed/);
});

test("null no longer allowed by an anyOf is breaking", () => {
  const report = compare(changed((t) => t.schemas[STATE].properties.fee.anyOf.pop()));
  assertChange(report, `${P}/fee/anyOf`, "major", /null no longer allowed/);
});

test("null no longer allowed by an enum is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.status.enum = ["active", "closed"])));
  assertChange(report, `${P}/status/enum`, "major", /null no longer allowed/);
});

test("a minimum raised is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.fee.anyOf[0].minimum = 1)));
  assertChange(report, `${P}/fee/anyOf/0/minimum`, "major", /raised/);
});

test("a maximum lowered is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.fee.anyOf[0].maximum = 999)));
  assertChange(report, `${P}/fee/anyOf/0/maximum`, "major", /lowered/);
});

test("a pattern changed is breaking", () => {
  const report = compare(changed((t) => (t.schemas[COMMON].$defs.code.pattern = "^[A-Z]{2}$")));
  assertChange(report, `${COMMON}#/$defs/code/pattern`, "major", /pattern changed/);
});

test("additionalProperties changed from allowed to false is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].$defs.money.additionalProperties = false)));
  assertChange(report, `${STATE}#/$defs/money/additionalProperties`, "major", /allowed to false/);
});

test("an entity folder removed is breaking", () => {
  const report = compare(changed((t) => (t.folders = { cards: "card" })));
  assertChange(report, "src/kinds.ts#/KIND_BY_FOLDER/programs", "major", /folder removed/);
});

test("an entity folder renamed is breaking", () => {
  const report = compare(changed((t) => (t.folders = { cards: "card", loyalty: "program" })));
  assertChange(report, "src/kinds.ts#/KIND_BY_FOLDER/programs", "major", /renamed to "loyalty"/);
  assert.equal(report.minimum, "major");
});

test("an entity folder's kind changed is breaking", () => {
  const report = compare(changed((t) => (t.folders = { cards: "card", programs: "loyalty" })));
  assertChange(report, "src/kinds.ts#/KIND_BY_FOLDER/programs", "major", /kind changed/);
});

test("the id rule changed is breaking", () => {
  const report = compare(changed((t) => (t.schemas[COMMON].$defs.id.pattern = "^[a-z/-]+$")));
  assertChange(report, `${COMMON}#/$defs/id/pattern`, "major");
});

test("a $ref retargeted to another file with the same relative refs is compared in each file", () => {
  const B = "schema/v0/b.schema.json";
  const x = { items: { $ref: "#/$defs/z" } };
  const withRef = (ref: string) =>
    changed((t) => {
      t.schemas[STATE].$defs.x = x;
      t.schemas[STATE].$defs.z = { type: "string" };
      t.schemas[STATE].properties.list = { $ref: ref };
      t.schemas[B] = { $defs: { x, z: { type: "string", maxLength: 1 } } };
    });
  const report = compareTrees(withRef("#/$defs/x"), withRef("b.schema.json#/$defs/x"), "1.0.0");
  assertChange(report, `${P}/list/items/maxLength`, "major");
});

function withChoice(oneOf: Json[]): Tree {
  return changed((t) => (t.schemas[STATE].properties.alt = { oneOf }));
}

test("a oneOf member added is breaking", () => {
  const report = compareTrees(withChoice([{ type: "number" }, { type: "string" }]), withChoice([{ type: "number" }, { type: "string" }, { type: "integer" }]), "1.0.0");
  assertChange(report, `${P}/alt/oneOf`, "major", /member added/);
});

test("a oneOf member widened is breaking", () => {
  const report = compareTrees(withChoice([{ type: "integer" }, { type: "string" }]), withChoice([{ type: "number" }, { type: "string" }]), "1.0.0");
  assertChange(report, `${P}/alt/oneOf/0/type`, "major", /widened/);
});

test("a definition widened that a oneOf reaches through a $ref is breaking", () => {
  const before = withChoice([{ $ref: "#/$defs/money" }, { type: "string" }]);
  const after = withChoice([{ $ref: "#/$defs/money" }, { type: "string" }]) as Tree & { schemas: Record<string, Json> };
  after.schemas[STATE].$defs.money.properties.amount.type = "number";
  assertChange(compareTrees(before, after, "1.0.0"), `${STATE}#/$defs/money/properties/amount/type`, "major", /oneOf/);
});

function kindsTree(kinds: string[], folders: Record<string, string>, segment = 1): Tree {
  const text = [
    `export type Kind = ${kinds.map((k) => `"${k}"`).join(" | ")};`,
    `export const KIND_BY_FOLDER: Readonly<Record<string, Kind>> = {`,
    ...Object.entries(folders).map(([folder, kind]) => `  "${folder}": "${kind}",`),
    `};`,
    `export function kindOfId(id: string) { return KIND_BY_FOLDER[id.split("/")[${segment}]]; }`,
  ].join("\n");
  const parsed = treeFrom({ schemas: {}, kinds: text, redirects: null, dataFiles: baseTree().dataFiles });
  return { ...baseTree(), folders: parsed.folders, pathRule: parsed.pathRule };
}

test("a new entity folder with its new Kind member is a minor change", () => {
  const before = kindsTree(["card", "program"], { cards: "card", programs: "program" });
  const after = kindsTree(["card", "program", "hotel"], { cards: "card", programs: "program", hotels: "hotel" });
  const report = compareTrees(before, after, "1.0.0");
  assertChange(report, "src/kinds.ts#/KIND_BY_FOLDER/hotels", "minor", /new entity folder/);
  assert.equal(report.minimum, "minor");
});

test("an entity folder removed with its Kind member is breaking", () => {
  const before = kindsTree(["card", "program"], { cards: "card", programs: "program" });
  const after = kindsTree(["card"], { cards: "card" });
  const report = compareTrees(before, after, "1.0.0");
  assertChange(report, "src/kinds.ts#/KIND_BY_FOLDER/programs", "major", /folder removed/);
  assert.equal(report.minimum, "major");
});

test("the segment rule in kindOfId changed is breaking", () => {
  const before = kindsTree(["card", "program"], { cards: "card", programs: "program" });
  const after = kindsTree(["card", "program"], { cards: "card", programs: "program" }, 2);
  assertChange(compareTrees(before, after, "1.0.0"), "src/kinds.ts", "major", /id or path rules/);
});

test("the id or path rules in src/kinds.ts changed is breaking", () => {
  const report = compare(changed((t) => (t.pathRule = "export function kindOfId(id) { return id.split(\"/\")[2]; }")));
  assertChange(report, "src/kinds.ts", "major", /id or path rules/);
});

test("a previous tree without src/kinds.ts is breaking", () => {
  const report = compareTrees({ ...baseTree(), pathRule: "" }, baseTree(), "1.0.0");
  assertChange(report, "src/kinds.ts", "major", /id or path rules/);
});

test("a new schema file is a minor change", () => {
  const report = compare(changed((t) => (t.schemas["schema/v0/new.schema.json"] = { type: "object" })));
  assertChange(report, "schema/v0/new.schema.json", "minor", /new schema file/);
});

test("a new optional property is a minor change", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.added = { type: "string" })));
  assertChange(report, `${P}/added`, "minor", /new optional property/);
});

test("a widened type is a minor change", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.name.type = ["string", "null"])));
  assertChange(report, `${P}/name/type`, "minor", /widened/);
});

test("an enum value added is a minor change", () => {
  const report = compare(changed((t) => t.schemas[STATE].properties.segment.enum.push("corporate")));
  assertChange(report, `${P}/segment/enum`, "minor", /"corporate" added/);
});

test("an anyOf member added is a minor change", () => {
  const report = compare(changed((t) => t.schemas[STATE].properties.parent.anyOf.push({ type: "null" })));
  assertChange(report, `${P}/parent/anyOf`, "minor", /member added/);
});

test("a minimum lowered is a minor change", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.name.minLength = 0)));
  assertChange(report, `${P}/name/minLength`, "minor", /lowered/);
});

test("additionalProperties changed from false to allowed is a minor change", () => {
  const report = compare(changed((t) => delete t.schemas[STATE].additionalProperties));
  assertChange(report, `${STATE}#/additionalProperties`, "minor", /widened/);
});

test("a new entity folder is a minor change", () => {
  const report = compare(changed((t) => (t.folders = { ...t.folders, hotels: "hotel" })));
  assertChange(report, "src/kinds.ts#/KIND_BY_FOLDER/hotels", "minor", /new entity folder/);
});

test("a new country folder is a minor change", () => {
  const report = compare(withData(baseTree(), { "data/ca/cards/bank/card.json": "hash-ca" }));
  assertChange(report, "data/ca/", "minor", /new country/);
  assert.equal(report.minimum, "minor");
});

test("additions stay minor from 1.0", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.added = { type: "string" })), "1.2.0");
  assert.equal(report.minimum, "minor");
});

test("only data files changed is a patch", () => {
  const after = withData(baseTree(), { [`data/${CARD}.json`]: "hash-card-2", "data/us/cards/bank/other.json": "hash-other" });
  const report = compare(after);
  assert.equal(report.minimum, "patch");
  assert.ok(report.changes.every((c) => c.minimum === "patch"));
  assertChange(report, "data/", "patch", /1 entity added, 1 changed/);
});

test("data only stays a patch from 1.0", () => {
  const after = withData(baseTree(), { [`data/${CARD}.json`]: "hash-card-2" });
  assert.equal(compare(after, "1.0.0").minimum, "patch");
});

test("nothing changed is none", () => {
  const report = compare(baseTree());
  assert.deepEqual(report, { previous: "1.0.0", changes: [], minimum: "none" });
});

test("a breaking change needs a minor on 0.x", () => {
  assert.equal(compare(withoutData(baseTree(), CARD), "0.9.3").minimum, "minor");
});

test("a breaking change needs a major from 1.0", () => {
  const report = compare(withoutData(baseTree(), CARD), "1.0.0");
  assert.equal(report.minimum, "major");
  assertChange(report, `data/${CARD}.json`, "major");
});

test("a v-prefixed previous version is read the same way", () => {
  assert.equal(compare(withoutData(baseTree(), CARD), "v2.3.4").minimum, "major");
});

test("an unreadable previous version is an error", () => {
  assert.throws(() => compare(baseTree(), "latest"), /version/);
});

test("no previous tree allows any bump", () => {
  assert.deepEqual(compareTrees(null, baseTree(), null), { previous: null, changes: [], minimum: "none" });
});

test("an unknown keyword change is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.tags.contains = { const: "x" })));
  assertChange(report, `${P}/tags/contains`, "major", /unclassified/);
});

test("a changed $id is breaking, since $refs resolve against it", () => {
  const report = compare(changed((t) => (t.schemas[STATE].$id = "other.schema.json")));
  assertChange(report, `${STATE}#/$id`, "major", /unclassified/);
});

test("annotations added, changed or removed are not changes to the format", () => {
  const report = compare(
    changed((t) => {
      const state = t.schemas[STATE];
      Object.assign(state, { title: "Thing", description: "A thing.", $comment: "note" });
      Object.assign(state.properties.name, { description: "Its name.", examples: ["A"], default: "A", deprecated: true, readOnly: true, writeOnly: false });
      Object.assign(state.$defs.money, { title: "Money" });
    }),
  );
  assert.deepEqual(report.changes, []);
});

test("an annotation next to a real change doesn't hide it", () => {
  const report = compare(changed((t) => Object.assign(t.schemas[STATE].properties.name, { description: "Its name.", minLength: 2 })));
  assert.deepEqual(report.changes.map((c) => [c.pointer, c.minimum]), [[`${P}/name/minLength`, "major"]]);
});

test("items are walked", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.tags.items.pattern = "^x")));
  assertChange(report, `${P}/tags/items/pattern`, "major");
});

test("a $ref retargeted within common is resolved and compared", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.code.$ref = "common.schema.json#/$defs/code")));
  assertChange(report, `${P}/code/pattern`, "major", /pattern changed/);
});

test("a $ref replaced by the same schema inline is no change", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.code = { type: "string", pattern: "^[a-z0-9][a-z0-9-]*$" })));
  assert.deepEqual(report.changes, []);
});

test("an unresolvable $ref is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties.code.$ref = "common.schema.json#/$defs/missing")));
  assertChange(report, `${P}/code/$ref`, "major", /cannot be resolved/);
});

test("a then branch narrowed is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].allOf[0].then.properties.business.const = null)));
  assertChange(report, `${STATE}#/allOf/0/then/properties/business/const`, "major");
});

test("an else branch widened is a minor change", () => {
  const report = compare(changed((t) => delete t.schemas[STATE].allOf[0].else.properties.business.type));
  assertChange(report, `${STATE}#/allOf/0/else/properties/business/type`, "minor", /widened/);
});

test("an if condition changed is breaking", () => {
  const report = compare(changed((t) => (t.schemas[STATE].allOf[0].if.properties.segment.const = "business")));
  assertChange(report, `${STATE}#/allOf/0/if`, "major", /condition changed/);
});

test("an allOf entry added is breaking", () => {
  const report = compare(changed((t) => t.schemas[STATE].allOf.push({ required: ["extra"] })));
  assertChange(report, `${STATE}#/allOf`, "major", /entry added/);
});

test("integer widened to number is a minor change", () => {
  const report = compare(changed((t) => (t.schemas[STATE].$defs.money.properties.amount.type = "number")));
  assertChange(report, `${STATE}#/$defs/money/properties/amount/type`, "minor", /widened/);
  assert.equal(report.minimum, "minor");
});

test("a property name with a slash is escaped in the pointer", () => {
  const report = compare(changed((t) => (t.schemas[STATE].properties["a/b"] = { type: "string" })));
  assertChange(report, `${P}/a~1b`, "minor");
});

test("the overall minimum is the largest change", () => {
  const after = changed((t) => (t.schemas[STATE].properties.added = { type: "string" }));
  const report = compareTrees(baseTree(), withoutData(after, CARD), "1.0.0");
  assert.equal(report.minimum, "major");
});

test("reportText says when there is no previous release", () => {
  assert.match(reportText({ previous: null, changes: [], minimum: "none" }), /no previous release/i);
});

test("reportText says when nothing changed", () => {
  assert.match(reportText({ previous: "v0.1.0", changes: [], minimum: "none" }), /Nothing changed since v0\.1\.0/);
});

test("reportText lists each change and the overall minimum", () => {
  const text = reportText({
    previous: "v0.1.0",
    changes: [{ pointer: `${P}/extra`, what: "property removed", minimum: "minor" }],
    minimum: "minor",
  });
  assert.match(text, /v0\.1\.0/);
  assert.match(text, /`schema\/v0\/thing\.state\.schema\.json#\/properties\/extra`: property removed \(minor\)/);
  assert.match(text, /Minimum bump: \*\*minor\*\*/);
});

test("parseKindByFolder reads the object literal", () => {
  const text = `export type Kind = "a";\nexport const KIND_BY_FOLDER: Readonly<Record<string, Kind>> = {\n  cards: "card",\n  "transfer-bonuses": "transfer-bonus",\n};\nexport const OTHER = {};\n`;
  assert.deepEqual(parseKindByFolder(text), { cards: "card", "transfer-bonuses": "transfer-bonus" });
});

test("parseKindByFolder throws when the literal is missing", () => {
  assert.throws(() => parseKindByFolder("export const OTHER = {};"), /KIND_BY_FOLDER/);
});

test("parseKindByFolder throws on an entry it cannot read", () => {
  assert.throws(() => parseKindByFolder(`export const KIND_BY_FOLDER = {\n  cards: kindOf("card"),\n};`), /KIND_BY_FOLDER/);
});

test("parseKindByFolder throws on a duplicate folder", () => {
  assert.throws(() => parseKindByFolder(`export const KIND_BY_FOLDER = { cards: "card", cards: "card" };`), /duplicate/);
});

test("treeFrom builds ids from data files and parses the rest", () => {
  const tree = treeFrom({
    schemas: { [COMMON]: JSON.stringify(commonSchema()) },
    kinds: `export type Kind = "card";\nexport const KIND_BY_FOLDER = { cards: "card" };`,
    redirects: `{ "us/cards/bank/old": "${CARD}" }`,
    dataFiles: new Map([[`data/${CARD}.json`, "h1"]]),
  });
  assert.deepEqual([...tree.ids], [CARD]);
  assert.deepEqual(tree.folders, { cards: "card" });
  assert.equal(tree.pathRule, "");
  assert.deepEqual(tree.redirects, { "us/cards/bank/old": CARD });
  assert.deepEqual(tree.schemas[COMMON], commonSchema());
});

test("treeFrom reads a missing redirects file as empty", () => {
  const tree = treeFrom({ schemas: {}, kinds: `export type Kind = "card";\nexport const KIND_BY_FOLDER = {};`, redirects: null, dataFiles: new Map() });
  assert.deepEqual(tree.redirects, {});
});

test("treeFrom reads the path rule as kinds.ts without the Kind type and the folder map, whitespace collapsed", () => {
  const kinds = `export type Kind =\n  | "card"\n  | "program";\n\nexport const KIND_BY_FOLDER = {\n  cards: "card",\n};\n\nexport function kindOfId(id: string) {\n  return id;\n}\n`;
  const tree = treeFrom({ schemas: {}, kinds, redirects: null, dataFiles: new Map() });
  assert.equal(tree.pathRule, "export function kindOfId(id: string) { return id; }");
});

test("treeFrom throws when kinds.ts has no Kind type", () => {
  assert.throws(() => treeFrom({ schemas: {}, kinds: `export const KIND_BY_FOLDER = {};`, redirects: null, dataFiles: new Map() }), /Kind type/);
});

test("treeFrom throws when kinds.ts has two Kind types", () => {
  const kinds = `export type Kind = "a";\nexport type Kind = "b";\nexport const KIND_BY_FOLDER = {};`;
  assert.throws(() => treeFrom({ schemas: {}, kinds, redirects: null, dataFiles: new Map() }), /Kind type/);
});

test("treeFrom throws on a kinds.ts without semicolons instead of hiding its rules", () => {
  const kinds = `export type Kind = "card" | "program"\nexport const KIND_BY_FOLDER = { cards: "card", programs: "program" }\nexport function kindOfId(id: string) {\n  const segments = id.split("/");\n  return KIND_BY_FOLDER[segments[1]] ?? null\n}\n`;
  assert.throws(() => treeFrom({ schemas: {}, kinds, redirects: null, dataFiles: new Map() }), /Kind type/);
});

test("treeFrom reads a missing src/kinds.ts as no folders and an empty path rule", () => {
  const tree = treeFrom({ schemas: {}, kinds: null, redirects: null, dataFiles: new Map() });
  assert.deepEqual([tree.folders, tree.pathRule], [{}, ""]);
});

test("treeFrom names a schema file it cannot parse", () => {
  assert.throws(
    () => treeFrom({ schemas: { [STATE]: "{" }, kinds: `export type Kind = "card";\nexport const KIND_BY_FOLDER = {};`, redirects: null, dataFiles: new Map() }),
    /thing\.state\.schema\.json/,
  );
});
