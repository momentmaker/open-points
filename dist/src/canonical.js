const FIRST_KEYS = ["$schema", "id"];
function rank(key) {
    const index = FIRST_KEYS.indexOf(key);
    return index === -1 ? FIRST_KEYS.length : index;
}
function compareKeys(a, b) {
    return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}
export function canonicalize(value) {
    if (Array.isArray(value))
        return value.map(canonicalize);
    if (value === null || typeof value !== "object")
        return value;
    const record = value;
    return Object.fromEntries(Object.keys(record)
        .sort(compareKeys)
        .map((key) => [key, canonicalize(record[key])]));
}
export function formatJson(value) {
    return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}
