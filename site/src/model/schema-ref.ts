import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_URL } from "./paths.js";

export interface SchemaCondition {
  when: string;
  type: string;
}

export interface SchemaField {
  name: string;
  path: string;
  required: "always" | "never" | "some";
  requiredWhen: string | null;
  type: string;
  conditions: SchemaCondition[];
  description: string | null;
  values: string[] | null;
  children: SchemaField[];
}

export interface SchemaDoc {
  kind: string;
  file: string;
  title: string;
  description: string | null;
  group: "entity" | "record" | "shared";
  fields: SchemaField[];
  githubUrl: string;
}

type Node = Record<string, unknown>;
type Defs = Record<string, unknown>;
interface When {
  key: string;
  values: string[];
}
interface Variant {
  node: Node;
  suffix: string;
  when?: When | null;
}
interface Conditional {
  when: When;
  properties: Node;
}

export const SCHEMA_PATH = "/data/schema/";
const SCHEMA_REPO_DIR = `${REPO_URL}/blob/main/schema/v0/`;
const COMMON = "common.schema.json#/$defs/";
const LOCAL = "#/$defs/";
const MAX_DEPTH = 8;

const COMMON_LABELS: Record<string, string> = {
  id: "id",
  slug: "slug",
  none: '"none"',
  date: "date (YYYY, YYYY-MM or YYYY-MM-DD)",
  monthDay: "month and day (MM-DD)",
  fullDate: "date (YYYY-MM-DD)",
  dateSpec: "date or date window",
  money: "money",
  url: "URL",
  localizedName: "name by language",
  source: "source",
};

const KIND_TITLES: Record<string, string> = { timeline: "Timeline and events", common: "Shared definitions" };

export function schemaPath(kind: string): string {
  return `${SCHEMA_PATH}${kind}/`;
}

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Node[] => (Array.isArray(value) ? value.filter(isNode) : []);
const humanize = (name: string) => name.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
const unique = <T>(items: T[]) => [...new Set(items)];

const commonScopes = new WeakMap<Defs, Defs>();
function commonScope(defs: Defs): Defs {
  let scope = commonScopes.get(defs);
  if (!scope) {
    scope = { ...defs };
    for (const [key, value] of Object.entries(defs)) if (key.startsWith(COMMON)) scope[`${LOCAL}${key.slice(COMMON.length)}`] = value;
    commonScopes.set(defs, scope);
  }
  return scope;
}

function commonName(ref: string, defs: Defs): string | null {
  if (ref.startsWith(COMMON)) return ref.slice(COMMON.length);
  if (!ref.startsWith(LOCAL)) return null;
  const name = ref.slice(LOCAL.length);
  return defs[ref] !== undefined && defs[ref] === defs[`${COMMON}${name}`] ? name : null;
}

function resolve(ref: string, defs: Defs): { node: Node; defs: Defs; common: string | null } {
  const target = defs[ref];
  if (!isNode(target)) throw new Error(`$ref ${ref} does not resolve`);
  const common = commonName(ref, defs);
  return { node: target, defs: common === null ? defs : commonScope(defs), common };
}

function objectLike(node: Node, defs: Defs): boolean {
  if (typeof node.$ref === "string") return objectLike(resolve(node.$ref, defs).node, resolve(node.$ref, defs).defs);
  if (isNode(node.properties)) return true;
  const alternatives = list(node.oneOf ?? node.anyOf);
  return alternatives.length > 0 && alternatives.every((member) => objectLike(member, defs));
}

function objectTyped(node: unknown, defs: Defs): boolean {
  if (!isNode(node)) return false;
  if (typeof node.$ref === "string") {
    const target = resolve(node.$ref, defs);
    return objectTyped(target.node, target.defs);
  }
  return node.type === "object" || isNode(node.properties);
}

interface Parts {
  parts: string[];
  nullable: boolean;
}

function merge(all: Parts[]): Parts {
  return { parts: all.flatMap((p) => p.parts), nullable: all.some((p) => p.nullable) };
}

function orList(items: string[]): string {
  if (items.length <= 2) return items.join(" or ");
  return `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;
}

function compose({ parts, nullable }: Parts): string {
  const items = unique(nullable ? [...parts, "null"] : parts);
  return items.length === 0 ? "any" : orList(items);
}

const wrap = (text: string) => (text.includes(" or ") || text.startsWith("one of") ? `(${text})` : text);

function bounds(node: Node): string {
  const limits: [string, string][] = [["minimum", "≥"], ["exclusiveMinimum", ">"], ["maximum", "≤"], ["exclusiveMaximum", "<"]];
  const found = limits.filter(([key]) => typeof node[key] === "number").map(([key, sign]) => `${sign} ${node[key]}`);
  return found.length > 0 ? ` ${found.join(" and ")}` : "";
}

function scalarParts(type: string, node: Node, defs: Defs): Parts {
  switch (type) {
    case "null":
      return { parts: [], nullable: true };
    case "integer":
    case "number":
      return { parts: [`${type}${bounds(node)}`], nullable: false };
    case "array": {
      const items = isNode(node.items) ? wrap(typeText(node.items, defs)) : "any";
      const minItems = typeof node.minItems === "number" && node.minItems >= 1;
      return { parts: [`${minItems ? "non-empty list" : "list"} of ${items}`], nullable: false };
    }
    case "object": {
      if (node.maxProperties === 0) return { parts: ["empty object"], nullable: false };
      if (!isNode(node.additionalProperties)) return { parts: ["object"], nullable: false };
      const key = isNode(node.propertyNames) ? wrap(typeText(node.propertyNames, defs)) : "string";
      return { parts: [`map of ${key} to ${wrap(typeText(node.additionalProperties, defs))}`], nullable: false };
    }
    default:
      return { parts: [type], nullable: false };
  }
}

function typeParts(node: unknown, defs: Defs): Parts {
  if (!isNode(node)) return { parts: ["any"], nullable: false };
  if (typeof node.$ref === "string") {
    const target = resolve(node.$ref, defs);
    const label = target.common === null ? undefined : COMMON_LABELS[target.common];
    if (label !== undefined) return { parts: [label], nullable: false };
    if (target.common === null && node.$ref.startsWith(LOCAL) && objectLike(target.node, target.defs)) {
      return { parts: [humanize(node.$ref.slice(LOCAL.length))], nullable: false };
    }
    return typeParts(target.node, target.defs);
  }
  const alternatives = isNode(node.properties) ? [] : list(node.anyOf ?? node.oneOf);
  if (alternatives.length > 0) return merge(alternatives.map((member) => typeParts(member, defs)));
  if (Array.isArray(node.enum)) {
    const values = node.enum.filter((value) => value !== null).map(String);
    return { parts: values.length > 0 ? [`one of: ${values.join(", ")}`] : [], nullable: node.enum.includes(null) };
  }
  if ("const" in node) return node.const === null ? { parts: [], nullable: true } : { parts: [JSON.stringify(node.const)], nullable: false };
  const types = (Array.isArray(node.type) ? node.type : [node.type]).filter((t): t is string => typeof t === "string");
  if (types.length === 0) return { parts: [isNode(node.properties) ? "object" : "any"], nullable: false };
  return merge(types.map((type) => scalarParts(type, node, defs)));
}

export function typeText(node: unknown, defs: Record<string, unknown>): string {
  return compose(typeParts(node, defs));
}

function valuesOf(node: unknown, defs: Defs): string[] {
  if (!isNode(node)) return [];
  if (typeof node.$ref === "string") {
    const target = resolve(node.$ref, defs);
    return target.common === null ? valuesOf(target.node, target.defs) : [];
  }
  const alternatives = list(node.anyOf ?? node.oneOf);
  if (alternatives.length > 0) return alternatives.flatMap((member) => valuesOf(member, defs));
  if (Array.isArray(node.enum)) return node.enum.filter((value) => value !== null).map(String);
  if (typeof node.const === "string") return [node.const];
  return valuesOf(node.items, defs);
}

function variantsOf(node: unknown, defs: Defs, suffix: string, depth: number): Variant[] {
  if (!isNode(node)) return [];
  if (depth > MAX_DEPTH) throw new Error("A schema nests deeper than the reference can follow");
  if (typeof node.$ref === "string") {
    const target = resolve(node.$ref, defs);
    return target.common === null ? variantsOf(target.node, target.defs, suffix, depth + 1) : [];
  }
  if (isNode(node.properties)) return [{ node, suffix }];
  const alternatives = list(node.anyOf ?? node.oneOf);
  if (alternatives.length > 0) return alternatives.flatMap((member) => variantsOf(member, defs, suffix, depth + 1));
  if (isNode(node.items)) return variantsOf(node.items, defs, `${suffix}[]`, depth + 1);
  if (isNode(node.additionalProperties)) return variantsOf(node.additionalProperties, defs, `${suffix}.<key>`, depth + 1);
  return [];
}

const requires = (v: Variant, name: string) => Array.isArray(v.node.required) && v.node.required.includes(name);
const whenText = (when: When) => `When ${when.key} is ${orList(when.values)}`;

function ifTest(test: unknown, where: string): { key: string; value: string } {
  const properties = isNode(test) && isNode(test.properties) ? Object.entries(test.properties) : [];
  const [entry] = properties;
  const value = entry && isNode(entry[1]) ? entry[1].const : undefined;
  if (properties.length !== 1 || !(typeof value === "string" || typeof value === "boolean")) {
    throw new Error(`An "if" at ${where || "the top"} isn't one field equal to one value, which the reference can't describe`);
  }
  return { key: entry![0], value: String(value) };
}

function conditionalsOf(node: Node, defs: Defs, where: string): Conditional[] {
  const out: Conditional[] = [];
  for (const rule of [node, ...list(node.allOf)].filter((r) => "if" in r)) {
    const { key, value } = ifTest(rule.if, where);
    if (isNode(rule.then) && isNode(rule.then.properties)) out.push({ when: { key, values: [value] }, properties: rule.then.properties });
    if (!isNode(rule.else) || !isNode(rule.else.properties)) continue;
    const others = valuesOf((node.properties as Node | undefined)?.[key], defs).filter((v) => v !== value);
    if (others.length === 0) throw new Error(`An "else" at ${where || "the top"} depends on ${key}, whose other values the reference can't list`);
    out.push({ when: { key, values: others }, properties: rule.else.properties });
  }
  return out;
}

function typeOf(node: Node, defs: Defs): string | null {
  if (typeof node.$ref === "string") return typeOf(resolve(node.$ref, defs).node, resolve(node.$ref, defs).defs);
  if (typeof node.type === "string") return node.type;
  return isNode(node.properties) ? "object" : null;
}

function narrowedText(bases: unknown[], narrowing: unknown, defs: Defs): string {
  const bare = isNode(narrowing) && Object.keys(narrowing).length === 1 && typeof narrowing.type === "string" && narrowing.type !== "null";
  if (!bare) return typeText(narrowing, defs);
  const alternatives = bases.filter(isNode).flatMap((b) => (isNode(b.properties) ? [b] : list(b.anyOf ?? b.oneOf).length > 0 ? list(b.anyOf ?? b.oneOf) : [b]));
  const matching = alternatives.filter((alt) => typeOf(alt, defs) === narrowing.type);
  return matching.length > 0 ? compose(merge(matching.map((alt) => typeParts(alt, defs)))) : typeText(narrowing, defs);
}

function conditionsFor(name: string, bases: unknown[], conditionals: Conditional[], defs: Defs): SchemaCondition[] {
  const grouped: { key: string; type: string; values: string[] }[] = [];
  for (const c of conditionals.filter((c) => name in c.properties)) {
    const type = narrowedText(bases, c.properties[name], defs);
    const same = grouped.find((g) => g.key === c.when.key && g.type === type);
    if (same) same.values.push(...c.when.values);
    else grouped.push({ key: c.when.key, type, values: [...c.when.values] });
  }
  return grouped.map((g) => ({ when: whenText({ key: g.key, values: unique(g.values) }), type: g.type }));
}

function scoped(when: When | null | undefined, base: string): When | null {
  return when ? { key: base === "" ? when.key : `${base}.${when.key}`, values: when.values } : null;
}

function joined(variants: Variant[]): Variant[] {
  const out: Variant[] = [];
  for (const v of variants) {
    const same = out.find((o) => o.node === v.node && o.suffix === v.suffix);
    if (!same) out.push({ ...v, when: v.when ?? null });
    else if (!same.when || !v.when || same.when.key !== v.when.key) same.when = null;
    else same.when = { key: same.when.key, values: unique([...same.when.values, ...v.when.values]) };
  }
  return out;
}

function childVariants(name: string, having: Variant[], conditionals: Conditional[], base: string, defs: Defs): Variant[] {
  const plain = having.flatMap((v) => variantsOf((v.node.properties as Node)[name], defs, "", 0).map((found) => ({ ...found, when: v.when ?? null })));
  const narrowed = conditionals.filter((c) => name in c.properties).map((c) => ({ c, found: variantsOf(c.properties[name], defs, "", 0) }));
  if (!narrowed.some(({ found }) => found.length > 0)) return joined(plain);
  const conditional = narrowed.flatMap(({ c, found }) => {
    const when = scoped(c.when, base);
    if (found.length > 0) return found.map((f) => ({ ...f, when }));
    return objectTyped(c.properties[name], defs) ? [{ node: { properties: {} }, suffix: "", when }] : [];
  });
  return joined([...plain, ...conditional]);
}

function constOf(v: Variant, key: string): string | null {
  const property = (v.node.properties as Node)[key];
  return isNode(property) && (typeof property.const === "string" || typeof property.const === "boolean") ? String(property.const) : null;
}

function requirement(variants: Variant[], name: string): Pick<SchemaField, "required" | "requiredWhen"> {
  const needing = variants.filter((v) => requires(v, name));
  if (needing.length === variants.length) return { required: "always", requiredWhen: null };
  if (needing.length === 0) return { required: "never", requiredWhen: null };
  for (const key of Object.keys(needing[0]!.node.properties as Node)) {
    const values = needing.map((v) => constOf(v, key));
    if (values.some((value) => value === null)) continue;
    const others = variants.filter((v) => !needing.includes(v)).map((v) => constOf(v, key));
    if (others.some((value) => value === null || values.includes(value))) continue;
    return { required: "some", requiredWhen: `When ${key} is ${unique(values as string[]).join(" or ")}` };
  }
  const whens = variants.map((v) => v.when ?? null);
  if (whens.every((w): w is When => w !== null) && unique(whens.map((w) => w.key)).length === 1) {
    const needed = unique(needing.flatMap((v) => v.when!.values));
    const rest = variants.filter((v) => !needing.includes(v)).flatMap((v) => v.when!.values);
    if (!rest.some((value) => needed.includes(value))) return { required: "some", requiredWhen: whenText({ key: whens[0]!.key, values: needed }) };
  }
  return { required: "some", requiredWhen: "In some variants" };
}

function fieldsOf(variants: Variant[], base: string, defs: Defs, depth: number): SchemaField[] {
  if (depth > MAX_DEPTH) throw new Error(`${base} nests deeper than the reference can follow`);
  const names = unique(variants.flatMap((v) => Object.keys(v.node.properties as Node)));
  const conditionals = variants.flatMap((v) => conditionalsOf(v.node, defs, base));
  return names.map((name) => {
    const having = variants.filter((v) => name in (v.node.properties as Node));
    const nodes = having.map((v) => (v.node.properties as Node)[name]);
    const path = base === "" ? name : `${base}.${name}`;
    const values = unique(nodes.flatMap((node) => valuesOf(node, defs)));
    const found = childVariants(name, having, conditionals, base, defs);
    const suffix = found[0]?.suffix ?? "";
    return {
      name,
      path,
      ...requirement(variants, name),
      type: compose(merge(nodes.map((node) => typeParts(node, defs)))),
      conditions: conditionsFor(name, nodes, conditionals, defs),
      description: nodes.map((node) => (isNode(node) && typeof node.description === "string" ? node.description : null)).find((d) => d !== null) ?? null,
      values: values.length > 0 ? values : null,
      children: found.length > 0 ? fieldsOf(found.filter((v) => v.suffix === suffix), `${path}${suffix}`, defs, depth + 1) : [],
    };
  });
}

function patternNote(node: Node): string | null {
  if (typeof node.pattern === "string") return `Pattern: ${node.pattern}`;
  if (isNode(node.propertyNames) && typeof node.propertyNames.pattern === "string") return `Keys match: ${node.propertyNames.pattern}`;
  return null;
}

function fileDefs(schema: Node, common: Node): Defs {
  const defs: Defs = {};
  for (const [name, node] of Object.entries(isNode(schema.$defs) ? schema.$defs : {})) defs[`${LOCAL}${name}`] = node;
  for (const [name, node] of Object.entries(isNode(common.$defs) ? common.$defs : {})) defs[`${COMMON}${name}`] = node;
  return defs;
}

function kindOfFile(file: string): string {
  return file.replace(/\.state\.schema\.json$/, "").replace(/\.schema\.json$/, "");
}

function titleOf(kind: string): string {
  if (KIND_TITLES[kind]) return KIND_TITLES[kind];
  const words = kind.replace(/-/g, " ");
  return `${words[0]!.toUpperCase()}${words.slice(1)}`;
}

function commonFields(common: Node, defs: Defs): SchemaField[] {
  return Object.entries(common.$defs as Node).map(([name, def]) => {
    const node = def as Node;
    const found = variantsOf(node, defs, "", 0);
    const suffix = found[0]?.suffix ?? "";
    return {
      name,
      path: name,
      required: "never",
      requiredWhen: null,
      type: COMMON_LABELS[name] ?? typeText(node, defs),
      conditions: [],
      description: patternNote(node),
      values: valuesOf(node, defs).length > 0 ? valuesOf(node, defs) : null,
      children: found.length > 0 ? fieldsOf(found.filter((v) => v.suffix === suffix), `${name}${suffix}`, defs, 1) : [],
    };
  });
}

const GROUP_ORDER = { entity: 0, record: 1, shared: 2 };

export function schemaDocs(schemaDir: string): SchemaDoc[] {
  const read = (file: string) => JSON.parse(readFileSync(join(schemaDir, file), "utf8")) as Node;
  const files = readdirSync(schemaDir).filter((f) => f.endsWith(".json")).sort();
  const common = read("common.schema.json");
  const wrappers = new Set(files.filter((f) => !f.includes(".state.") && files.includes(f.replace(".schema.json", ".state.schema.json"))));
  const docs = files
    .filter((file) => !wrappers.has(file))
    .map((file): SchemaDoc => {
      const schema = file === "common.schema.json" ? common : read(file);
      const kind = kindOfFile(file);
      const defs = fileDefs(schema, common);
      const group = file.includes(".state.") ? "entity" : kind === "timeline" || kind === "common" ? "shared" : "record";
      const fields = kind === "common" ? commonFields(common, defs) : fieldsOf([{ node: schema, suffix: "" }], "", defs, 1);
      return {
        kind,
        file,
        title: titleOf(kind),
        description: typeof schema.description === "string" ? schema.description : null,
        group,
        fields,
        githubUrl: `${SCHEMA_REPO_DIR}${file}`,
      };
    });
  return docs.sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || (a.group === "shared" ? (a.kind === "timeline" ? -1 : 1) : 0));
}

export function fieldAnchor(path: string): string {
  return path.replace(/<key>/g, "key").replace(/\[\]/g, "-list").replace(/[^A-Za-z0-9_]+/g, "-").replace(/^-+|-+$/g, "");
}

export interface SchemaLevel {
  path: string | null;
  fields: SchemaField[];
}

export function childLevelPath(field: SchemaField): string | null {
  const first = field.children[0];
  return first ? first.path.slice(0, -(first.name.length + 1)) : null;
}

export function schemaLevels(doc: SchemaDoc): SchemaLevel[] {
  const levels: SchemaLevel[] = [{ path: null, fields: doc.fields }];
  const visit = (fields: SchemaField[]) => {
    for (const field of fields) {
      const path = childLevelPath(field);
      if (path === null) continue;
      levels.push({ path, fields: field.children });
      visit(field.children);
    }
  };
  visit(doc.fields);
  return levels;
}
