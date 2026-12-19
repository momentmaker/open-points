import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { localToday } from "../dates.js";
import { boundView } from "./bound.js";
export { loadDataset, readDatasetFile } from "../dataset.js";
export { createOpenPoints, } from "./open-points.js";
export { stateOf } from "../state.js";
export { replay, isVerified } from "../replay.js";
export { toWindow } from "../dates.js";
export { airportIndex } from "../geo.js";
export { canBook, convert } from "../routes.js";
export { resolveId } from "../redirect-ids.js";
export { datasetFromFile } from "../dataset-file.js";
export function packageRoot(from = dirname(fileURLToPath(import.meta.url))) {
    let dir = from;
    while (true) {
        const manifest = join(dir, "package.json");
        if (existsSync(manifest)) {
            const { name } = JSON.parse(readFileSync(manifest, "utf-8"));
            if (name === "open-points")
                return dir;
        }
        const parent = dirname(dir);
        if (parent === dir)
            throw new Error(`no open-points package.json above ${from}`);
        dir = parent;
    }
}
export function bundledDataset(root = packageRoot()) {
    const file = join(root, "build", "dataset.json");
    if (!existsSync(file))
        throw new Error("build/dataset.json is missing; run npm run build");
    return JSON.parse(readFileSync(file, "utf-8"));
}
const view = boundView(() => bundledDataset(), localToday);
export function openPoints() {
    return view();
}
export const card = (id) => view().card(id);
export const program = (id) => view().program(id);
export const entity = (id) => view().entity(id);
export const list = (kind) => view().list(kind);
export const search = (text, opts) => view().search(text, opts);
export const changes = (opts) => view().changes(opts);
export const awardPrice = (request) => view().awardPrice(request);
export const eligibility = (card, history) => view().eligibility(card, history);
export const routes = (from, to, opts) => view().routes(from, to, opts);
export const asOf = (date, opts) => view().asOf(date, opts);
