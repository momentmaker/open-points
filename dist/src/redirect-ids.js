export const REDIRECTS_FILE = "redirects.json";
export function parseRedirects(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch (e) {
        throw new Error(`${REDIRECTS_FILE}: ${e.message}`);
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`${REDIRECTS_FILE}: must be an object of old id to new id`);
    }
    for (const [key, value] of Object.entries(parsed)) {
        if (typeof value !== "string")
            throw new Error(`${REDIRECTS_FILE}: "${key}" must map to a string`);
    }
    return parsed;
}
export function resolveId(redirects, id) {
    return Object.hasOwn(redirects, id) ? redirects[id] : id;
}
