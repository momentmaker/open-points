export type Change =
  | { op: "set"; path: string; from: unknown; to: unknown }
  | { op: "add"; path: string; to: unknown }
  | { op: "remove"; path: string; from: unknown };

type Obj = Record<string, unknown>;

export class ChangeError extends Error {}

export function parsePointer(path: string): string[] {
  if (!path.startsWith("/")) throw new ChangeError(`Invalid JSON Pointer "${path}": must start with "/"`);
  return path
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
}

export function applyChange(state: Obj, change: Change): Obj {
  const next = structuredClone(state);
  const keys = parsePointer(change.path);
  const last = keys.pop() as string;
  let parent: unknown = next;
  for (const key of keys) {
    if (!isObj(parent)) throw new ChangeError(`${change.path}: parent is ${describe(parent)}, not an object`);
    if (!Object.hasOwn(parent, key)) throw new ChangeError(`${change.path}: "${key}" does not exist`);
    parent = parent[key];
  }
  if (!isObj(parent)) throw new ChangeError(`${change.path}: parent is ${describe(parent)}, not an object`);

  const exists = Object.hasOwn(parent, last);
  if (change.op === "add") {
    if (exists) throw new ChangeError(`${change.path}: add target already exists; use "set"`);
    parent[last] = structuredClone(change.to);
    return next;
  }
  if (!exists) throw new ChangeError(`${change.path}: ${change.op} target does not exist`);
  if (!deepEqual(parent[last], change.from)) {
    throw new ChangeError(
      `${change.path}: expected from=${JSON.stringify(change.from)} but state has ${JSON.stringify(parent[last])}; an earlier event may be missing`,
    );
  }
  if (change.op === "set") parent[last] = structuredClone(change.to);
  else delete parent[last];
  return next;
}
