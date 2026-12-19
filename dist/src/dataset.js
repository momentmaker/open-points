import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { localToday } from "./dates.js";
import { loadRedirects } from "./redirects.js";
import { KIND_BY_FOLDER, kindOfId } from "./kinds.js";
export { stateOf } from "./state.js";
export function loadDataset(dataDir) {
    const entities = new Map();
    const issues = [];
    const files = readdirSync(dataDir, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.split(sep).join("/"))
        .sort();
    for (const rel of files) {
        const id = rel.slice(0, -".json".length);
        const file = `data/${rel}`;
        const kind = kindOfId(id);
        if (!kind) {
            issues.push({
                file,
                message: `cannot tell what kind of entity this is from its path; files go in <country>/<folder>/..., where folder is one of: ${Object.keys(KIND_BY_FOLDER).join(", ")}`,
            });
            continue;
        }
        const text = readFileSync(join(dataDir, rel), "utf-8");
        try {
            entities.set(id, { id, kind, file, text, json: JSON.parse(text) });
        }
        catch (e) {
            issues.push({ file, message: `invalid JSON: ${e.message}` });
        }
    }
    return { dataset: { entities }, issues };
}
export function readDatasetFile(root) {
    const { dataset, issues } = loadDataset(join(root, "data"));
    if (issues.length > 0) {
        throw new Error(`data has issues:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
    }
    const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf-8"));
    const entities = Object.fromEntries([...dataset.entities].map(([id, entity]) => [id, entity.json]));
    return { version, today: localToday(), entities, redirects: loadRedirects(root) };
}
