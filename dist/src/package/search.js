import { aliasIndex, normalize } from "../../site/src/lib/palette.js";
import { entityPages } from "../../site/src/model/pages.js";
import { searchEntries } from "../../site/src/model/search.js";
const cache = new WeakMap();
function prepared(dataset, today) {
    const found = cache.get(dataset);
    if (found?.today === today)
        return found;
    const pages = entityPages(dataset, today);
    const made = { today, index: aliasIndex(searchEntries(dataset, today, pages)), pageAt: new Map(pages.map((page) => [page.path, page])) };
    cache.set(dataset, made);
    return made;
}
export function searchEntities(dataset, today, text, limit) {
    const raw = text.trim();
    const key = normalize(raw);
    if (!key)
        return [];
    const { index, pageAt } = prepared(dataset, today);
    const keys = Object.keys(index.aliases);
    const targetsWhere = (matches) => keys.filter(matches).flatMap((alias) => index.aliases[alias]).sort((a, b) => a - b);
    const ranked = [
        ...(index.codes[raw] ?? []),
        ...(index.aliases[key] ?? []),
        ...targetsWhere((alias) => alias !== key && alias.startsWith(key)),
        ...targetsWhere((alias) => !alias.startsWith(key) && alias.includes(key)),
    ];
    return [...new Set(ranked)].slice(0, limit).map((i) => {
        const { id, kind, name } = pageAt.get(index.targets[i].path);
        return { id, kind, name };
    });
}
