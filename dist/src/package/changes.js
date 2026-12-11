import { realDate } from "../dates.js";
import { allPastItems } from "../../site/src/model/listable.js";
import { entityName } from "../../site/src/model/names.js";
import { SITE_URL } from "../../site/src/model/paths.js";
export function changeItems(dataset, today, opts) {
    const since = opts.since === undefined ? null : realDate(opts.since);
    return allPastItems(dataset, today)
        .filter((item) => since === null || item.date >= since)
        .slice(0, opts.limit ?? 50)
        .map((item) => ({
        date: item.date,
        id: item.entityId,
        name: entityName(dataset, item.entityId, today, "changes"),
        kind: item.kind,
        audience: item.audience,
        text: item.text,
        url: `${SITE_URL}${item.path}`,
    }));
}
