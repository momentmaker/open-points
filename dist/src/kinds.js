export const KIND_BY_FOLDER = {
    cards: "card",
    programs: "program",
    issuers: "issuer",
    transfers: "transfer",
    carriers: "carrier",
    alliances: "alliance",
    rules: "rule",
    "transfer-bonuses": "transfer-bonus",
    taxonomy: "categories",
    geo: "airports",
    "award-charts": "award-chart",
    "hotel-charts": "hotel-chart",
};
export const TIMELINE_KINDS = new Set(["card", "program", "issuer", "transfer", "carrier", "alliance", "rule", "award-chart", "hotel-chart"]);
export const AIRPORTS_ID = "global/geo/airports";
export function kindOfId(id) {
    const segments = id.split("/");
    if (segments.length < 3)
        return null;
    const folder = segments[1];
    return Object.hasOwn(KIND_BY_FOLDER, folder) ? KIND_BY_FOLDER[folder] : null;
}
