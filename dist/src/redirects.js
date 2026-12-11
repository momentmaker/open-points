import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kindOfId } from "./kinds.js";
import { parseRedirects, REDIRECTS_FILE } from "./redirect-ids.js";
export { parseRedirects, resolveId } from "./redirect-ids.js";
export function loadRedirects(root) {
    let text;
    try {
        text = readFileSync(join(root, REDIRECTS_FILE), "utf-8");
    }
    catch (e) {
        throw new Error(`${REDIRECTS_FILE}: ${e.message}`);
    }
    return parseRedirects(text);
}
export function redirectIssues(redirects, ids) {
    const issues = [];
    const keys = Object.keys(redirects);
    for (const key of keys) {
        const target = redirects[key];
        if (kindOfId(key) === null)
            issues.push(`"${key}" is not an entity id`);
        if (kindOfId(target) === null)
            issues.push(`"${key}": target "${target}" is not an entity id`);
        else if (!ids.has(target))
            issues.push(`"${key}": target "${target}" is not an existing entity id`);
        if (ids.has(key))
            issues.push(`"${key}" still exists as an entity; remove the redirect or the id's move`);
        if (Object.hasOwn(redirects, target))
            issues.push(`"${key}": target "${target}" is itself redirected (chain or loop)`);
    }
    if (keys.some((key, i) => i > 0 && keys[i - 1] > key))
        issues.push("keys are not sorted");
    return issues;
}
