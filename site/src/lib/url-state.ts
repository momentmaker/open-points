export type Params = Record<string, string>;

export function readParams(search: string, known: readonly string[]): { params: Params; unknown: string[] } {
  const params: Params = {};
  const unknown: string[] = [];
  for (const [key, value] of new URLSearchParams(search)) {
    if (!known.includes(key)) {
      if (!unknown.includes(key)) unknown.push(key);
    } else if (!Object.hasOwn(params, key)) {
      params[key] = value;
    }
  }
  return { params, unknown };
}

export function writeParams(params: Params): string {
  const query = new URLSearchParams();
  for (const key of Object.keys(params).sort()) if (params[key] !== "") query.set(key, params[key]!);
  const text = query.toString();
  return text === "" ? "" : `?${text}`;
}

export function listParam(value: string | undefined): string[] {
  if (value === undefined) return [];
  return [...new Set(value.split(",").map((item) => item.trim()).filter((item) => item !== ""))];
}
