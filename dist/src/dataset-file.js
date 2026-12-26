import { formatJson } from "./canonical.js";
import { kindOfId } from "./kinds.js";
export function datasetFromFile(file) {
    const entities = new Map();
    for (const [id, json] of Object.entries(file.entities)) {
        const kind = kindOfId(id);
        if (!kind)
            throw new Error(`dataset file: cannot tell what kind of entity "${id}" is from its path`);
        entities.set(id, { id, kind, file: `data/${id}.json`, text: formatJson(json), json });
    }
    return { entities };
}
function sortedRecord(record) {
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
}
export function datasetFileText(file) {
    return `${JSON.stringify({ ...file, entities: sortedRecord(file.entities), redirects: sortedRecord(file.redirects) })}\n`;
}
