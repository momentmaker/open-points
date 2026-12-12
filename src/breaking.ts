import { canonicalize } from "./canonical.js";
import { deepEqual } from "./pointer.js";
import { parseRedirects, resolveId, type Redirects } from "./redirects.js";

export type Bump = "none" | "patch" | "minor" | "major";

export interface Tree {
  schemas: Record<string, unknown>;
  ids: ReadonlySet<string>;
  redirects: Redirects;
  folders: Readonly<Record<string, string>>;
  pathRule: string;
  dataFiles: ReadonlyMap<string, string>;
}

export interface RedirectChange {
  from: string;
  to: string | null;
  kind: "moved" | "added" | "retargeted" | "removed";
}

export interface BreakingChange {
  pointer: string;
  what: string;
  minimum: Bump;
  redirect?: RedirectChange;
}

export interface BreakingReport {
  previous: string | null;
  changes: BreakingChange[];
  minimum: Bump;
}

export interface TreeSource {
  schemas: Readonly<Record<string, string>>;
  kinds: string | null;
  redirects: string | null;
  dataFiles: ReadonlyMap<string, string>;
}

type Effect = "breaking" | "addition" | "data";

interface Found {
  pointer: string;
  what: string;
  effect: Effect;
  redirect?: RedirectChange;
}

const BUMP_ORDER: readonly Bump[] = ["none", "patch", "minor", "major"];

export function compareTrees(before: Tree | null, after: Tree, previousVersion: string | null): BreakingReport {
  if (before === null) return { previous: null, changes: [], minimum: "none" };
  const breakingBump = breakingBumpAfter(previousVersion);
  const moves = idChanges(before, after);
  const moveTargets = new Set(moves.flatMap((f) => (f.redirect?.kind === "moved" ? [`data/${f.redirect.to}.json`] : [])));
  const found = [
    ...schemaChanges(before, after),
    ...folderChanges(before.folders, after.folders),
    ...pathRuleChanges(before.pathRule, after.pathRule),
    ...moves,
    ...redirectChanges(before.redirects, after.redirects, before.ids),
    ...countryChanges(before.ids, after.ids),
    ...dataChanges(before.dataFiles, after.dataFiles, moveTargets),
  ];
  const changes = found.map(({ pointer, what, effect, redirect }): BreakingChange => ({
    pointer,
    what,
    minimum: bumpFor(effect, breakingBump),
    ...(redirect === undefined ? {} : { redirect }),
  }));
  const minimum = changes.reduce<Bump>((max, c) => (BUMP_ORDER.indexOf(c.minimum) > BUMP_ORDER.indexOf(max) ? c.minimum : max), "none");
  return { previous: previousVersion, changes, minimum };
}

function breakingBumpAfter(previousVersion: string | null): Bump {
  if (previousVersion === null) return "major";
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(previousVersion);
  if (!match) throw new Error(`previous version "${previousVersion}" is not a semver version`);
  return match[1] === "0" ? "minor" : "major";
}

function bumpFor(effect: Effect, breakingBump: Bump): Bump {
  if (effect === "breaking") return breakingBump;
  return effect === "addition" ? "minor" : "patch";
}

export function reportText(report: BreakingReport): string {
  const lines = ["## check-breaking", ""];
  if (report.previous === null) {
    lines.push("No previous release: any bump is allowed.");
    return `${lines.join("\n")}\n`;
  }
  if (report.changes.length === 0) {
    lines.push(`Nothing changed since ${report.previous}.`, "", "Minimum bump: **none**");
    return `${lines.join("\n")}\n`;
  }
  lines.push(`Compared with ${report.previous}:`, "");
  for (const change of report.changes) lines.push(`- \`${change.pointer}\`: ${change.what} (${change.minimum})`);
  lines.push("", `Minimum bump: **${report.minimum}**`);
  return `${lines.join("\n")}\n`;
}

const KIND_BY_FOLDER_LITERAL = /export const KIND_BY_FOLDER\b[^=]*=\s*\{([^}]*)\}/;

export function parseKindByFolder(text: string): Record<string, string> {
  const literal = KIND_BY_FOLDER_LITERAL.exec(text);
  if (!literal) throw new Error("src/kinds.ts: cannot find the KIND_BY_FOLDER object literal");
  const folders: Record<string, string> = {};
  for (const raw of literal[1].split(",")) {
    const entry = raw.trim();
    if (entry === "") continue;
    const match = /^(?:([A-Za-z_$][\w$]*)|"([^"\\]*)")\s*:\s*"([^"\\]*)"$/.exec(entry);
    if (!match) throw new Error(`src/kinds.ts: cannot parse KIND_BY_FOLDER entry ${JSON.stringify(entry)}`);
    const folder = match[1] ?? match[2];
    if (Object.hasOwn(folders, folder)) throw new Error(`src/kinds.ts: duplicate KIND_BY_FOLDER folder "${folder}"`);
    folders[folder] = match[3];
  }
  return folders;
}

const KIND_TYPE = /export type Kind\s*=\s*(?:\|?\s*"[^"\\]*"\s*)+;/g;

export function pathRuleOf(kindsText: string): string {
  const kindTypes = kindsText.match(KIND_TYPE) ?? [];
  if (kindTypes.length !== 1) throw new Error(`src/kinds.ts: expected exactly one Kind type declaration, found ${kindTypes.length}`);
  return kindsText
    .replace(KIND_TYPE, "")
    .replace(new RegExp(`${KIND_BY_FOLDER_LITERAL.source}\\s*;?`), "")
    .replace(/\s+/g, " ")
    .trim();
}

export function treeFrom(source: TreeSource): Tree {
  const schemas: Record<string, unknown> = {};
  for (const [path, text] of Object.entries(source.schemas)) {
    try {
      schemas[path] = JSON.parse(text);
    } catch (e) {
      throw new Error(`${path}: ${(e as Error).message}`);
    }
  }
  const ids = new Set(
    [...source.dataFiles.keys()]
      .filter((path) => path.startsWith("data/") && path.endsWith(".json"))
      .map((path) => path.slice("data/".length, -".json".length)),
  );
  return {
    schemas,
    ids,
    redirects: source.redirects === null ? {} : parseRedirects(source.redirects),
    folders: source.kinds === null ? {} : parseKindByFolder(source.kinds),
    pathRule: source.kinds === null ? "" : pathRuleOf(source.kinds),
    dataFiles: source.dataFiles,
  };
}

function escapeSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function sortedUnion(a: Iterable<string>, b: Iterable<string>): string[] {
  return [...new Set([...a, ...b])].sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function folderChanges(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): Found[] {
  const found: Found[] = [];
  const pointer = (folder: string) => `src/kinds.ts#/KIND_BY_FOLDER/${escapeSegment(folder)}`;
  const added = Object.keys(after).filter((folder) => !Object.hasOwn(before, folder));
  const renameTargets = new Set<string>();
  for (const folder of Object.keys(before)) {
    if (!Object.hasOwn(after, folder)) {
      const target = added.find((candidate) => after[candidate] === before[folder] && !renameTargets.has(candidate));
      if (target === undefined) {
        found.push({ pointer: pointer(folder), what: "entity folder removed", effect: "breaking" });
      } else {
        renameTargets.add(target);
        found.push({ pointer: pointer(folder), what: `entity folder renamed to "${target}"`, effect: "breaking" });
      }
    } else if (after[folder] !== before[folder]) {
      found.push({ pointer: pointer(folder), what: `entity folder's kind changed from "${before[folder]}" to "${after[folder]}"`, effect: "breaking" });
    }
  }
  for (const folder of added) {
    if (!renameTargets.has(folder)) found.push({ pointer: pointer(folder), what: "new entity folder", effect: "addition" });
  }
  return found;
}

function pathRuleChanges(before: string, after: string): Found[] {
  if (before === after) return [];
  return [{ pointer: "src/kinds.ts", what: "unclassified change to the id or path rules in src/kinds.ts", effect: "breaking" }];
}

function validRedirectTarget(redirects: Redirects, ids: ReadonlySet<string>, id: string): boolean {
  if (!Object.hasOwn(redirects, id)) return false;
  const target = redirects[id];
  return ids.has(target) && !Object.hasOwn(redirects, target);
}

function idChanges(before: Tree, after: Tree): Found[] {
  const found: Found[] = [];
  for (const id of [...before.ids].filter((id) => !after.ids.has(id)).sort()) {
    const pointer = `data/${id}.json`;
    if (validRedirectTarget(after.redirects, after.ids, id)) {
      const to = after.redirects[id];
      found.push({ pointer, what: `id moved, redirected to "${to}"`, effect: "data", redirect: { from: id, to, kind: "moved" } });
    } else if (Object.hasOwn(after.redirects, id)) {
      found.push({ pointer, what: `id removed; its redirect to "${after.redirects[id]}" is not valid`, effect: "breaking" });
    } else {
      found.push({ pointer, what: "id removed without a redirect", effect: "breaking" });
    }
  }
  return found;
}

function redirectChanges(before: Redirects, after: Redirects, idsBefore: ReadonlySet<string>): Found[] {
  const found: Found[] = [];
  const pointer = (key: string) => `redirects.json#/${escapeSegment(key)}`;
  for (const key of sortedUnion(Object.keys(before), Object.keys(after))) {
    if (!Object.hasOwn(after, key)) {
      found.push({ pointer: pointer(key), what: "redirect removed", effect: "breaking", redirect: { from: key, to: null, kind: "removed" } });
    } else if (!Object.hasOwn(before, key)) {
      const redirect: RedirectChange = { from: key, to: after[key], kind: "added" };
      if (!idsBefore.has(key)) found.push({ pointer: pointer(key), what: `redirect added to "${after[key]}"`, effect: "data", redirect });
    } else if (before[key] !== after[key]) {
      const follows = resolveId(after, before[key]) === after[key];
      const redirect: RedirectChange = { from: key, to: after[key], kind: "retargeted" };
      found.push(
        follows
          ? { pointer: pointer(key), what: `redirect follows its target's move to "${after[key]}"`, effect: "data", redirect }
          : { pointer: pointer(key), what: `redirect target changed from "${before[key]}" to "${after[key]}"`, effect: "breaking", redirect },
      );
    }
  }
  return found;
}

function countryOf(id: string): string {
  return id.split("/")[0];
}

function countryChanges(before: ReadonlySet<string>, after: ReadonlySet<string>): Found[] {
  const known = new Set([...before].map(countryOf));
  const added = new Set([...after].map(countryOf).filter((country) => !known.has(country)));
  return [...added].sort().map((country) => ({ pointer: `data/${country}/`, what: "new country folder", effect: "addition" }));
}

function countOf(n: number, verb: string): string {
  return `${n} ${n === 1 ? "entity" : "entities"} ${verb}`;
}

function dataChanges(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, moveTargets: ReadonlySet<string>): Found[] {
  let added = 0;
  let changed = 0;
  for (const [path, hash] of after) {
    if (!before.has(path)) {
      if (!moveTargets.has(path)) added++;
    } else if (before.get(path) !== hash) changed++;
  }
  if (added === 0 && changed === 0) return [];
  const parts = [added > 0 ? countOf(added, "added") : null, changed > 0 ? (added > 0 ? `${changed} changed` : countOf(changed, "changed")) : null];
  return [{ pointer: "data/", what: parts.filter((p) => p !== null).join(", "), effect: "data" }];
}

const ONE_OF_NOTE = " (inside a oneOf, where a value may now match two members)";

function markOneOfAdditions(found: Found[], start: number) {
  for (let i = start; i < found.length; i++) {
    if (found[i].effect === "addition") found[i] = { ...found[i], what: `${found[i].what}${ONE_OF_NOTE}`, effect: "breaking" };
  }
}

function refsIn(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(refsIn);
  if (!isRecord(node)) return [];
  const own = typeof node.$ref === "string" ? [node.$ref] : [];
  return [...own, ...Object.values(node).flatMap(refsIn)];
}

function oneOfMembers(node: unknown): unknown[] {
  if (Array.isArray(node)) return node.flatMap(oneOfMembers);
  if (!isRecord(node)) return [];
  const own = Array.isArray(node.oneOf) ? node.oneOf : [];
  return [...own, ...Object.values(node).flatMap(oneOfMembers)];
}

// Subschemas under these test data instead of constraining it, so narrowing one can flip which data it matches.
const TEST_KEYWORDS = ["if", "not"];

function testSubschemas(node: unknown): unknown[] {
  if (Array.isArray(node)) return node.flatMap(testSubschemas);
  if (!isRecord(node)) return [];
  const own = TEST_KEYWORDS.filter((keyword) => Object.hasOwn(node, keyword)).map((keyword) => node[keyword]);
  return [...own, ...Object.values(node).flatMap(testSubschemas)];
}

function targetsReachedFrom(files: Record<string, unknown>, startsIn: (root: unknown) => unknown[]): Set<string> {
  const reached = new Set<string>();
  const queue: Resolved[] = [];
  const follow = (file: string, node: unknown) => {
    for (const ref of refsIn(node)) {
      const target = resolveRef({ files, file, node }, ref);
      if (target !== null && !reached.has(target.key)) {
        reached.add(target.key);
        queue.push(target);
      }
    }
  };
  for (const [file, root] of Object.entries(files)) follow(file, startsIn(root));
  while (queue.length > 0) {
    const target = queue.pop()!;
    follow(target.file, target.node);
  }
  return reached;
}

function insideAny(targets: ReadonlySet<string>, pointer: string): boolean {
  return [...targets].some((key) => pointer === key || pointer.startsWith(`${key}/`));
}

function reachedInEither(before: Tree, after: Tree, startsIn: (root: unknown) => unknown[]): Set<string> {
  return new Set([...targetsReachedFrom(before.schemas, startsIn), ...targetsReachedFrom(after.schemas, startsIn)]);
}

function schemaChanges(before: Tree, after: Tree): Found[] {
  const found = walkSchemas(before, after, reachedInEither(before, after, testSubschemas));
  const reachedFromOneOf = reachedInEither(before, after, oneOfMembers);
  return found.map((f) => (f.effect === "addition" && insideAny(reachedFromOneOf, f.pointer) ? { ...f, what: `${f.what}${ONE_OF_NOTE}`, effect: "breaking" } : f));
}

function walkSchemas(before: Tree, after: Tree, reachedFromTests: ReadonlySet<string>): Found[] {
  const found: Found[] = [];
  for (const path of sortedUnion(Object.keys(before.schemas), Object.keys(after.schemas))) {
    if (!Object.hasOwn(after.schemas, path)) {
      found.push({ pointer: path, what: "schema file removed", effect: "breaking" });
    } else if (!Object.hasOwn(before.schemas, path)) {
      found.push({ pointer: path, what: "new schema file", effect: "addition" });
    } else {
      const walk = new SchemaWalk(found, reachedFromTests);
      walk.compare({ files: before.schemas, file: path, node: before.schemas[path] }, { files: after.schemas, file: path, node: after.schemas[path] }, `${path}#`);
    }
  }
  return found;
}

interface Side {
  files: Record<string, unknown>;
  file: string;
  node: unknown;
}

interface Resolved extends Side {
  key: string;
}

const LOWER_BOUNDS = new Set(["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties"]);
const UPPER_BOUNDS = new Set(["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties"]);
const STRING_CONSTRAINTS = new Set(["pattern", "format"]);
const SUBSCHEMAS = new Set(["items", "additionalProperties", "propertyNames", "then", "else"]);
const ALTERNATIVES = new Set(["anyOf", "oneOf"]);
const ANNOTATIONS = new Set(["title", "description", "$comment", "examples", "default", "deprecated", "readOnly", "writeOnly"]);

function resolveRef(side: Side, ref: string): Resolved | null {
  const hash = ref.indexOf("#");
  const filePart = hash === -1 ? ref : ref.slice(0, hash);
  const fragment = hash === -1 ? "" : ref.slice(hash + 1);
  const file = filePart === "" ? side.file : `${side.file.slice(0, side.file.lastIndexOf("/") + 1)}${filePart}`;
  if (!Object.hasOwn(side.files, file)) return null;
  if (fragment !== "" && !fragment.startsWith("/")) return null;
  let node: unknown = side.files[file];
  for (const raw of fragment === "" ? [] : fragment.slice(1).split("/")) {
    const segment = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isRecord(node) || !Object.hasOwn(node, segment)) return null;
    node = node[segment];
  }
  return { files: side.files, file, node, key: `${file}#${fragment}` };
}

function hasRef(node: unknown): node is Record<string, unknown> & { $ref: string } {
  return isRecord(node) && typeof node.$ref === "string";
}

function isRefOnly(node: unknown): boolean {
  return hasRef(node) && Object.keys(node).length === 1;
}

function isNullOnly(node: unknown): boolean {
  if (!isRecord(node)) return false;
  const keys = Object.keys(node);
  if (keys.length !== 1) return false;
  return node.type === "null" || (Array.isArray(node.type) && node.type.length === 1 && node.type[0] === "null") || node.const === null || (Array.isArray(node.enum) && node.enum.length === 1 && node.enum[0] === null);
}

function isStrings(values: unknown[]): values is string[] {
  return values.every((value) => typeof value === "string");
}

function show(value: unknown): string {
  return JSON.stringify(value);
}

function valueKey(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

class SchemaWalk {
  private readonly seen = new Set<string>();

  constructor(
    private readonly found: Found[],
    private readonly reachedFromTests: ReadonlySet<string>,
  ) {}

  private breaking(pointer: string, what: string) {
    this.found.push({ pointer, what, effect: "breaking" });
  }

  private addition(pointer: string, what: string) {
    this.found.push({ pointer, what, effect: "addition" });
  }

  private same(before: Side, after: Side): boolean {
    return before.file === after.file && deepEqual(before.node, after.node);
  }

  compare(before: Side, after: Side, pointer: string) {
    if (this.same(before, after)) return;
    const b = before.node;
    const a = after.node;
    if (typeof b === "boolean" || typeof a === "boolean") return this.compareBooleans(b, a, pointer);
    if (!isRecord(b) || !isRecord(a)) return this.breaking(pointer, "unclassified change: not a schema");
    if (hasRef(b) !== hasRef(a) && (isRefOnly(b) || isRefOnly(a))) return this.compareInlined(before, after, pointer);
    if (hasRef(b) || hasRef(a)) this.compareRefs(before, after, pointer);
    for (const keyword of sortedUnion(Object.keys(b), Object.keys(a))) {
      if (keyword === "$ref" || (deepEqual(b[keyword], a[keyword]) && (before.file === after.file || refsIn(b[keyword]).length === 0))) continue;
      this.compareKeyword(keyword, before, after, pointer);
    }
  }

  private compareBooleans(b: unknown, a: unknown, pointer: string) {
    if (a === true || b === false) return this.addition(pointer, "widened: now accepts any value");
    this.breaking(pointer, a === false ? "narrowed: now accepts no value" : "narrowed: now constrained by a schema");
  }

  private compareInlined(before: Side, after: Side, pointer: string) {
    const b = isRefOnly(before.node) ? this.resolveOrReport(before, pointer) : before;
    const a = isRefOnly(after.node) ? this.resolveOrReport(after, pointer) : after;
    if (b !== null && a !== null) this.compare(b, a, pointer);
  }

  private compareRefs(before: Side, after: Side, pointer: string) {
    if (!hasRef(before.node) || !hasRef(after.node)) {
      return this.breaking(`${pointer}/$ref`, hasRef(after.node) ? "unclassified change: $ref added" : "unclassified change: $ref removed");
    }
    const b = this.resolveOrReport(before, pointer);
    const a = this.resolveOrReport(after, pointer);
    if (b === null || a === null || b.key === a.key) return;
    const pair = `${b.key} ${a.key}`;
    if (this.seen.has(pair)) return;
    this.seen.add(pair);
    this.compare(b, a, pointer);
  }

  private resolveOrReport(side: Side, pointer: string): Resolved | null {
    const ref = (side.node as { $ref: string }).$ref;
    const resolved = resolveRef(side, ref);
    if (resolved === null) this.breaking(`${pointer}/$ref`, `$ref "${ref}" cannot be resolved`);
    return resolved;
  }

  private compareKeyword(keyword: string, before: Side, after: Side, pointer: string) {
    const b = before.node as Record<string, unknown>;
    const a = after.node as Record<string, unknown>;
    const at = `${pointer}/${escapeSegment(keyword)}`;
    if (ANNOTATIONS.has(keyword)) return;
    if (keyword === "type") return this.compareType(b.type, a.type, at);
    if (keyword === "enum") return this.compareEnum(b.enum, a.enum, at);
    if (keyword === "const") return this.compareConst(b, a, at);
    if (keyword === "required") return this.compareRequired(b, a, at);
    if (keyword === "properties") return this.compareMembers(before, after, keyword, at, "property");
    if (keyword === "$defs") return this.compareMembers(before, after, keyword, at, "definition");
    if (keyword === "if") return this.breaking(at, "condition changed");
    if (keyword === "allOf") return this.compareAllOf(before, after, at);
    if (keyword === "uniqueItems") return this.compareUniqueItems(b.uniqueItems, a.uniqueItems, at);
    if (LOWER_BOUNDS.has(keyword)) return this.compareBound(keyword, b[keyword], a[keyword], at, 1);
    if (UPPER_BOUNDS.has(keyword)) return this.compareBound(keyword, b[keyword], a[keyword], at, -1);
    if (STRING_CONSTRAINTS.has(keyword)) return this.compareStringConstraint(keyword, b[keyword], a[keyword], at);
    if (ALTERNATIVES.has(keyword)) return this.compareAlternatives(before, after, keyword, at);
    if (SUBSCHEMAS.has(keyword)) return this.compareSubschema(before, after, keyword, at);
    this.breaking(at, `unclassified change to ${keyword}`);
  }

  private child(side: Side, node: unknown): Side {
    return { files: side.files, file: side.file, node };
  }

  private compareSubschema(before: Side, after: Side, keyword: string, at: string) {
    const b = (before.node as Record<string, unknown>)[keyword] ?? true;
    const a = (after.node as Record<string, unknown>)[keyword] ?? true;
    if (keyword === "additionalProperties" && b === true && a === false) return this.breaking(at, "additionalProperties changed from allowed to false");
    this.compare(this.child(before, b), this.child(after, a), at);
  }

  private compareType(b: unknown, a: unknown, at: string) {
    if (a === undefined) return this.addition(at, "type removed: widened to any type");
    if (b === undefined) return this.breaking(at, `type added: narrowed to ${[a].flat().join(", ")}`);
    const before: unknown[] = [b].flat();
    const after: unknown[] = [a].flat();
    if (!isStrings(before) || !isStrings(after)) return this.breaking(at, "unclassified change to type");
    const covered = (t: string) => after.includes(t) || (t === "integer" && after.includes("number"));
    for (const t of before.filter((t) => !covered(t))) this.breaking(at, t === "null" ? "null no longer allowed" : `type "${t}" no longer allowed`);
    const added = after.filter((t) => !before.includes(t));
    if (added.length > 0) this.addition(at, `type widened: ${added.join(", ")} now allowed`);
  }

  private compareEnum(b: unknown, a: unknown, at: string) {
    if (a === undefined) return this.addition(at, "enum removed: widened to any value");
    if (b === undefined) return this.breaking(at, "enum added");
    if (!Array.isArray(b) || !Array.isArray(a)) return this.breaking(at, "unclassified change to enum");
    const afterKeys = new Set(a.map(valueKey));
    const beforeKeys = new Set(b.map(valueKey));
    for (const value of b.filter((v) => !afterKeys.has(valueKey(v)))) {
      this.breaking(at, value === null ? "null no longer allowed" : `enum value ${show(value)} removed`);
    }
    for (const value of a.filter((v) => !beforeKeys.has(valueKey(v)))) this.addition(at, `enum value ${show(value)} added`);
  }

  private compareConst(b: Record<string, unknown>, a: Record<string, unknown>, at: string) {
    if (!Object.hasOwn(a, "const")) return this.addition(at, "const removed: widened");
    if (!Object.hasOwn(b, "const")) return this.breaking(at, `const ${show(a.const)} added`);
    this.breaking(at, `const changed from ${show(b.const)} to ${show(a.const)}`);
  }

  private compareRequired(b: Record<string, unknown>, a: Record<string, unknown>, at: string) {
    const before = b.required ?? [];
    const after = a.required ?? [];
    if (!Array.isArray(before) || !Array.isArray(after)) return this.breaking(at, "unclassified change to required");
    const beforeProperties = isRecord(b.properties) ? b.properties : {};
    const afterProperties = isRecord(a.properties) ? a.properties : {};
    for (const name of after.filter((n) => !before.includes(n))) {
      if (Object.hasOwn(beforeProperties, name)) this.breaking(at, `${show(name)} added to required`);
      else if (!Object.hasOwn(afterProperties, name)) this.breaking(at, `${show(name)} added to required without a property schema`);
      else if (this.closedAndNotATest(b, at)) this.addition(at, `new required property ${show(name)}`);
      else this.breaking(at, `new required property ${show(name)} on an object that may already hold it (open, extending a $ref, or inside an if or not)`);
    }
    for (const name of before.filter((n) => !after.includes(n))) this.addition(at, `${show(name)} no longer required`);
  }

  private closedAndNotATest(b: Record<string, unknown>, at: string): boolean {
    const node = at.slice(0, -"/required".length);
    const segments = node.slice(node.indexOf("#") + 1).split("/");
    return (
      b.additionalProperties === false &&
      !["$ref", "patternProperties", "unevaluatedProperties"].some((keyword) => Object.hasOwn(b, keyword)) &&
      !segments.some((segment) => TEST_KEYWORDS.includes(segment)) &&
      !insideAny(this.reachedFromTests, node)
    );
  }

  private compareMembers(before: Side, after: Side, keyword: string, at: string, noun: "property" | "definition") {
    const b = (before.node as Record<string, unknown>)[keyword] ?? {};
    const a = (after.node as Record<string, unknown>)[keyword] ?? {};
    if (!isRecord(b) || !isRecord(a)) return this.breaking(at, `unclassified change to ${keyword}`);
    for (const name of sortedUnion(Object.keys(b), Object.keys(a))) {
      const memberAt = `${at}/${escapeSegment(name)}`;
      if (!Object.hasOwn(a, name)) this.breaking(memberAt, `${noun} removed`);
      else if (Object.hasOwn(b, name)) this.compare(this.child(before, b[name]), this.child(after, a[name]), memberAt);
      else if (noun === "definition") this.addition(memberAt, "new definition");
      else this.newProperty(name, before, after, memberAt);
    }
  }

  private newProperty(name: string, before: Side, after: Side, at: string) {
    const requiredIn = (side: Side) => {
      const required = (side.node as Record<string, unknown>).required;
      return Array.isArray(required) && required.includes(name);
    };
    if (!requiredIn(after)) this.addition(at, "new optional property");
    else if (requiredIn(before)) this.breaking(at, "schema added to a property that was already required");
  }

  private compareAlternatives(before: Side, after: Side, keyword: string, at: string) {
    const b = (before.node as Record<string, unknown>)[keyword];
    const a = (after.node as Record<string, unknown>)[keyword];
    if (a === undefined) return this.addition(at, `${keyword} removed: widened`);
    if (b === undefined) return this.breaking(at, `${keyword} added: narrowed`);
    if (!Array.isArray(b) || !Array.isArray(a)) return this.breaking(at, `unclassified change to ${keyword}`);
    const start = this.found.length;
    const { removed, added } = this.pairMembers(before, after, b, a, at);
    for (const member of removed) this.breaking(at, isNullOnly(member) ? `null no longer allowed (${keyword} member removed)` : `${keyword} member removed`);
    for (let i = 0; i < added.length; i++) this.addition(at, `${keyword} member added`);
    if (keyword === "oneOf") markOneOfAdditions(this.found, start);
  }

  private compareAllOf(before: Side, after: Side, at: string) {
    const b = (before.node as Record<string, unknown>).allOf;
    const a = (after.node as Record<string, unknown>).allOf;
    if (a === undefined) return this.addition(at, "allOf removed: widened");
    if (b === undefined) return this.breaking(at, "allOf added: narrowed");
    if (!Array.isArray(b) || !Array.isArray(a)) return this.breaking(at, "unclassified change to allOf");
    const { removed, added } = this.pairMembers(before, after, b, a, at);
    for (let i = 0; i < removed.length; i++) this.addition(at, "allOf entry removed: widened");
    for (let i = 0; i < added.length; i++) this.breaking(at, "allOf entry added: narrowed");
  }

  private pairMembers(before: Side, after: Side, b: unknown[], a: unknown[], at: string): { removed: unknown[]; added: unknown[] } {
    const unmatchedAfter = a.map((node, index) => ({ node, index }));
    const unmatchedBefore: unknown[] = [];
    for (const node of b) {
      const match = unmatchedAfter.findIndex((candidate) => this.same(this.child(before, node), this.child(after, candidate.node)));
      if (match === -1) unmatchedBefore.push(node);
      else unmatchedAfter.splice(match, 1);
    }
    const pairs = Math.min(unmatchedBefore.length, unmatchedAfter.length);
    for (let i = 0; i < pairs; i++) {
      const { node, index } = unmatchedAfter[i];
      this.compare(this.child(before, unmatchedBefore[i]), this.child(after, node), `${at}/${index}`);
    }
    return { removed: unmatchedBefore.slice(pairs), added: unmatchedAfter.slice(pairs).map((m) => m.node) };
  }

  private compareUniqueItems(b: unknown, a: unknown, at: string) {
    if (a === true) return this.breaking(at, "uniqueItems added: narrowed");
    if (b === true && (a === false || a === undefined)) return this.addition(at, "uniqueItems removed: widened");
    this.breaking(at, "unclassified change to uniqueItems");
  }

  private compareBound(keyword: string, b: unknown, a: unknown, at: string, direction: 1 | -1) {
    if (a === undefined) return this.addition(at, `${keyword} removed: widened`);
    if (b === undefined) return this.breaking(at, `${keyword} ${show(a)} added: narrowed`);
    if (typeof b !== "number" || typeof a !== "number") return this.breaking(at, `unclassified change to ${keyword}`);
    const verb = a > b ? "raised" : "lowered";
    const what = `${keyword} ${verb} from ${b} to ${a}`;
    if ((a - b) * direction > 0) this.breaking(at, what);
    else this.addition(at, what);
  }

  private compareStringConstraint(keyword: string, b: unknown, a: unknown, at: string) {
    if (a === undefined) return this.addition(at, `${keyword} removed: widened`);
    if (b === undefined) return this.breaking(at, `${keyword} added: narrowed`);
    this.breaking(at, `${keyword} changed from ${show(b)} to ${show(a)}`);
  }
}
