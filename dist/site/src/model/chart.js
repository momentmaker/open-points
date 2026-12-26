import { CABINS, provenance, SAME_COUNTRY } from "../../../src/awards.js";
import { stateOf } from "../../../src/state.js";
import { toWindow } from "../../../src/dates.js";
import { airportIndex, isRestZone, zoneSets } from "../../../src/geo.js";
import { parsePointer } from "../../../src/pointer.js";
import { canBook } from "../../../src/routes.js";
import { date, dateWindow, listText, money, monthDay, plural, points } from "../lib/format.js";
import { keyLabel } from "../lib/key-label.js";
import { changeText } from "./change-text.js";
import { entityBasics, entityOf, named } from "./entity.js";
import { byName, slugOf } from "./program.js";
const NOT_RECORDED = "Not recorded";
export function priceCell(price) {
    if (price === null)
        return { state: "unknown", text: NOT_RECORDED };
    if (price === "none")
        return { state: "none", text: "Not offered" };
    return { state: "price", text: points(price) };
}
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const byText = (a, b) => a.localeCompare(b, "en-US");
const countryNames = (codes) => codes.map((code) => regionNames.of(code) ?? code).sort(byText);
const CHART_FIELDS = {
    tables: "Price tables",
    zones: "Zones",
    seasons: "Seasons",
    surcharges: "Surcharges",
    notes: "Notes",
    dynamic_carriers: "Airlines priced dynamically",
    dynamic: "Dynamic price range",
    one_way: "One-way rule",
    distance_basis: "Distance basis",
    unit: "Price unit",
    pricing: "Pricing",
    categories: "Categories",
};
function chartEventText(event) {
    const texts = event.changes.map((change) => {
        const label = CHART_FIELDS[parsePointer(change.path)[0] ?? ""];
        return label ? `${label} changed` : changeText(change);
    });
    return [...new Set(texts)].join("; ");
}
export function chartBasics(dataset, id, today) {
    return entityBasics(dataset, id, today, { ownText: chartEventText });
}
function provenanceOf(dataset, id, today) {
    const entity = entityOf(dataset, id, id);
    const { sources, verified_as_of } = provenance(entity, today);
    const unique = [...new Map(sources.map((s) => [s.url, s])).values()];
    return { since: toWindow(entity.json.initial.effective), sources: unique, verified: verified_as_of };
}
function airportText(code, airports) {
    const airport = airports.get(code);
    return airport ? `${code} (${airport.name})` : code;
}
function zoneView(slug, zone, airports) {
    const empty = { countries: [], regions: [], regionsExcluded: [], airports: [], airportsExcluded: [] };
    if (isRestZone(zone)) {
        const except = countryNames(zone.except);
        return { slug, rest: true, text: except.length > 0 ? `Everywhere else, except ${listText(except)}` : "Everywhere else", except, ...empty };
    }
    return {
        slug,
        rest: false,
        text: null,
        except: [],
        countries: countryNames(zone.countries),
        regions: [...zone.regions].sort(),
        regionsExcluded: [...zone.regions_exclude].sort(),
        airports: [...zone.airports_include].sort().map((code) => airportText(code, airports)),
        airportsExcluded: [...zone.airports_exclude].sort().map((code) => airportText(code, airports)),
    };
}
function zoneMapsOf(dataset, state) {
    const tables = state.tables ?? [];
    const airports = airportIndex(dataset);
    const byTable = tables.map(() => null);
    const maps = zoneSets(state.zones, tables).map((set, i) => {
        const anchor = i === 0 ? "zones" : `zones-${i + 1}`;
        for (const t of set.tables)
            byTable[t] = anchor;
        const numbers = set.tables.map((t) => t + 1);
        const title = set.owner === "chart" ? "Zones" : `Zones for ${numbers.length === 1 ? "table" : "tables"} ${listText(numbers.map(String))}`;
        const zones = Object.keys(set.zones).sort().map((slug) => zoneView(slug, set.zones[slug], airports));
        return { anchor, title, tables: numbers, zones };
    });
    return { maps, byTable };
}
const DISTANCE_BASIS = {
    trip: "The whole trip is priced as one",
    segment: "Each flight is priced on its own and the prices are added",
};
const ONE_WAY = {
    allowed: { value: "Allowed", sentence: "One-way awards are allowed." },
    "half-round-trip": { value: "Half the round-trip price", sentence: "A one-way award costs half the round-trip price." },
    "not-allowed": { value: "Not allowed", sentence: "One-way awards aren't allowed." },
};
const LEVELS = { none: "None", low: "Low", high: "High" };
const levelText = (level) => (level === null ? NOT_RECORDED : (LEVELS[level] ?? level));
const AWARD_NOTES = { stopovers: "Stopovers", open_jaw: "Open jaws", mixed_cabin: "Mixed cabins" };
const HOTEL_NOTES = { free_night: "Free nights", other: "Other" };
function notesOf(notes, labels) {
    return Object.entries(labels).flatMap(([key, label]) => (typeof notes[key] === "string" ? [{ label, text: notes[key] }] : []));
}
function unitText(unit) {
    if (unit.kind === "currency")
        return unit.currency;
    return unit.kind === "named" ? unit.name : "Points";
}
function distanceText(band) {
    if (band === null)
        return null;
    return band.max === null ? `${points(band.min)} and over` : `${points(band.min)}–${points(band.max - 1)}`;
}
const LISTED_IN_HEADING = 3;
function withinText(within) {
    if (within === SAME_COUNTRY)
        return { full: "Only for trips inside a single country (any country)", short: "Only for trips inside a single country (any country)" };
    if (typeof within === "string")
        return { full: `Only within zone ${within}`, short: `Only within zone ${within}` };
    const places = [...countryNames(within.countries), ...within.regions, ...within.airports];
    const full = `Only within ${listText(places)}`;
    return { full, short: places.length > LISTED_IN_HEADING ? `Only within ${plural(places.length, "listed place")}` : full };
}
const ended = (range, today) => !("recurring" in range) && range.end < today;
function rangeText(range, today) {
    if ("recurring" in range)
        return `${monthDay(`2000-${range.start}`)} – ${monthDay(`2000-${range.end}`)}, every year`;
    return `${dateWindow(range.start, range.end)}${ended(range, today) ? " (ended)" : ""}`;
}
function seasonKeys(state) {
    const keys = new Set([...Object.keys(state.seasons ?? {}), ...(state.tables ?? []).flatMap((t) => (t.season === null ? [] : [t.season]))]);
    return [...keys].sort();
}
function seasonsOf(state, today) {
    return seasonKeys(state).map((key) => ({ key, label: keyLabel(key), ranges: (state.seasons?.[key] ?? []).map((range) => rangeText(range, today)) }));
}
function allSeasonsEnded(state, tables, today) {
    if (tables.length === 0 || tables.some((t) => t.season === null))
        return false;
    const ranges = seasonKeys(state).flatMap((key) => state.seasons?.[key] ?? []);
    return ranges.length > 0 && ranges.every((range) => ended(range, today));
}
const pricingGroup = (t) => JSON.stringify([t.carriers, t.within ?? null, t.tier?.rank ?? null]);
function carriersOf(table, ctx) {
    const { dataset, today, program } = ctx;
    if (table.carriers === "own")
        return { text: ctx.operator ? `${named(dataset, ctx.operator, today).name} flights` : "Its own flights", listed: null };
    if (table.carriers === "partners")
        return { text: "Partner airlines", listed: null };
    if (table.carriers === "all")
        return { text: "All airlines", listed: null };
    const listed = table.carriers.carriers
        .map((id) => {
        const note = !canBook(dataset, program.id, id, { asOf: today }) ? `Not bookable with ${program.name} as of ${date(today)}` : ctx.dynamic.has(id) ? "Priced dynamically" : null;
        return { ...named(dataset, id, today), note };
    })
        .sort(byName);
    const text = listed.length <= LISTED_IN_HEADING ? listText(listed.map((c) => c.name)) : `${listed.length} listed airlines`;
    return { text, listed };
}
function dynamicExcept(table, ctx) {
    const dynamic = [...ctx.dynamic];
    if (table.carriers === "all")
        return dynamic;
    if (table.carriers === "own")
        return dynamic.filter((id) => id === ctx.operator);
    if (table.carriers === "partners")
        return dynamic.filter((id) => id !== ctx.operator);
    return [];
}
function tableView(table, index, zoneMap, ctx) {
    const carriers = carriersOf(table, ctx);
    const season = table.season !== null ? `${keyLabel(table.season)} season` : !ctx.seasonal ? null : ctx.seasonalGroups.has(pricingGroup(table)) ? "Other dates" : "All dates";
    const tier = table.tier ? `${table.tier.name} (tier ${table.tier.rank})` : null;
    const within = table.within === undefined ? null : withinText(table.within);
    const heading = [carriers.text, table.trip === "one-way" ? "One-way" : "Round-trip", season, tier, within?.short ?? null].filter((part) => part !== null).join(" · ");
    const cabins = CABINS.filter((cabin) => table.rows.length === 0 || table.rows.some((r) => r.prices[cabin] !== "none"));
    const basis = table.distance_basis !== undefined && table.distance_basis !== ctx.chartBasis ? DISTANCE_BASIS[table.distance_basis] : null;
    return {
        anchor: `table-${index + 1}`,
        heading,
        carriers,
        within: within?.full ?? null,
        dynamicExcept: dynamicExcept(table, ctx).map((id) => named(ctx.dataset, id, ctx.today)).sort(byName),
        trip: table.trip,
        distanceBasis: basis,
        connectionsChangePrice: table.connections_change_price === true,
        zoneMap: table.rows.some((r) => r.from !== null) || (typeof table.within === "string" && table.within !== SAME_COUNTRY) ? zoneMap : null,
        hasRoute: table.rows.some((r) => r.from !== null),
        hasDistance: table.rows.some((r) => r.distance !== null),
        cabins,
        notOffered: CABINS.filter((cabin) => !cabins.includes(cabin)),
        rows: table.rows.map((r) => ({
            route: r.from !== null && r.to !== null ? { from: r.from, to: r.to, symmetric: r.symmetric } : null,
            distance: distanceText(r.distance),
            cells: cabins.map((cabin) => priceCell(r.prices[cabin])),
        })),
    };
}
function chartEntity(dataset, id, kind) {
    const entity = entityOf(dataset, id, id);
    if (entity.kind !== kind)
        throw new Error(`"${id}" is a ${entity.kind}, not ${kind === "award-chart" ? "an" : "a"} ${kind}`);
    return entity;
}
export const SEASONS_ENDED = "This chart's recorded seasons have all ended, so prices for future dates aren't recorded.";
export function zonesText(v) {
    if (v.zoneCount === 0)
        return "priced by distance";
    return v.zoneMaps.length > 1 ? plural(v.zoneMaps.length, "zone map") : plural(v.zoneCount, "zone");
}
function awardSummary(v, oneWay, today) {
    const who = v.program.name;
    if (v.pricing === "dynamic")
        return `${who} prices awards dynamically, with no published chart.`;
    if (v.pricing === "unknown")
        return `How ${who} prices awards isn't recorded.`;
    const over = v.zoneCount > 0 ? `over ${zonesText(v)}` : "priced by distance";
    const unit = v.unit === "Points" ? "points" : v.unit;
    const sentences = [`${who} prices awards from a published chart: ${plural(v.tables.length, "price table")} ${over}, in ${unit}.`];
    sentences.push(oneWay === null ? "Whether one-way awards are allowed isn't recorded." : (ONE_WAY[oneWay]?.sentence ?? `One-way awards: ${oneWay}.`));
    if (v.dynamicCarriers.length > 0)
        sentences.push(`${listText(v.dynamicCarriers.map((c) => c.name))} ${v.dynamicCarriers.length === 1 ? "is" : "are"} priced dynamically, not from the chart.`);
    const unbookable = new Set(v.tables.flatMap((t) => (t.carriers.listed ?? []).filter((c) => c.note?.startsWith("Not bookable")).map((c) => c.id)));
    if (unbookable.size > 0)
        sentences.push(`Its tables name ${plural(unbookable.size, "airline")} ${who} can't book as of ${date(today)}, by its partner rules as recorded.`);
    if (v.seasonsEnded)
        sentences.push(SEASONS_ENDED);
    return sentences.join(" ");
}
export function awardChartView(dataset, id, today) {
    const entity = chartEntity(dataset, id, "award-chart");
    const state = stateOf(entity, { asOf: today });
    const basics = chartBasics(dataset, id, today);
    if (!state || !basics)
        return null;
    const program = named(dataset, state.program, today);
    const programState = stateOf(entityOf(dataset, state.program, id), { asOf: today });
    const operator = typeof programState?.operator === "string" && dataset.entities.has(programState.operator) ? programState.operator : null;
    const tables = state.pricing === "chart" ? (state.tables ?? []) : [];
    const ctx = { dataset, today, program, operator, dynamic: new Set(state.dynamic_carriers), seasonal: tables.some((t) => t.season !== null), seasonalGroups: new Set(tables.filter((t) => t.season !== null).map(pricingGroup)), chartBasis: state.distance_basis };
    const zones = state.pricing === "chart" ? zoneMapsOf(dataset, state) : { maps: [], byTable: [] };
    const range = state.pricing === "dynamic" && state.dynamic && (state.dynamic.floor || state.dynamic.cap) ? state.dynamic : null;
    const draft = {
        id,
        slug: slugOf(id),
        name: basics.name,
        program,
        pricing: state.pricing,
        unit: unitText(state.unit),
        oneWay: state.one_way === null ? NOT_RECORDED : (ONE_WAY[state.one_way]?.value ?? state.one_way),
        distanceBasis: state.distance_basis === null ? null : DISTANCE_BASIS[state.distance_basis],
        dynamic: range ? CABINS.map((cabin) => ({ cabin, floor: priceCell(range.floor?.[cabin] ?? null), cap: priceCell(range.cap?.[cabin] ?? null) })) : null,
        dynamicCarriers: state.dynamic_carriers.map((carrier) => named(dataset, carrier, today)).sort(byName),
        surcharges: {
            default: levelText(state.surcharges.default),
            byCarrier: Object.entries(state.surcharges.by_carrier)
                .map(([carrier, s]) => ({ carrier: named(dataset, carrier, today), level: levelText(s.level), typical: s.typical_usd === null ? null : money(s.typical_usd * 100) }))
                .sort((a, b) => byName(a.carrier, b.carrier)),
        },
        notes: notesOf(state.notes, AWARD_NOTES),
        seasons: state.pricing === "chart" ? seasonsOf(state, today) : [],
        seasonsEnded: allSeasonsEnded(state, tables, today),
        zoneMaps: zones.maps,
        zoneCount: zones.maps.reduce((n, m) => n + m.zones.length, 0),
        tables: tables.map((table, i) => tableView(table, i, zones.byTable[i] ?? null, ctx)),
        ...provenanceOf(dataset, id, today),
    };
    return { ...draft, summary: awardSummary(draft, state.one_way, today), basics };
}
function levelsOf(categories) {
    const keys = [...new Set(Object.values(categories).flatMap((levels) => Object.keys(levels)))];
    const mean = (key) => {
        const values = Object.values(categories).map((levels) => levels[key]).filter((v) => typeof v === "number");
        return values.length === 0 ? Infinity : values.reduce((a, b) => a + b, 0) / values.length;
    };
    return keys.sort((a, b) => mean(a) - mean(b) || byText(a, b)).map((key) => ({ key, label: keyLabel(key) }));
}
const categoryOrder = (a, b) => a.localeCompare(b, "en-US", { numeric: true });
function hotelSummary(name, state, categories, levels) {
    if (state.pricing === "unknown")
        return `How ${name} prices free nights isn't recorded.`;
    if (state.pricing === "dynamic") {
        const head = `${name} prices free nights dynamically, with no published chart.`;
        const floor = state.dynamic?.floor ?? null;
        const cap = state.dynamic?.cap ?? null;
        if (floor !== null && cap !== null)
            return `${head} Recorded prices run from ${points(floor)} to ${points(cap)} points.`;
        if (floor !== null)
            return `${head} The lowest price we've recorded is ${points(floor)} points.`;
        if (cap !== null)
            return `${head} The highest price we've recorded is ${points(cap)} points.`;
        return head;
    }
    const values = Object.values(state.categories ?? {}).flatMap((levels) => Object.values(levels)).filter((v) => typeof v === "number");
    const range = values.length > 0 ? `, from ${points(Math.min(...values))} to ${points(Math.max(...values))} points` : "";
    return `${name} prices free nights from a published chart: ${plural(categories, "category", "categories")} at ${plural(levels, "price level")}${range}.`;
}
export function hotelChartView(dataset, id, today) {
    const entity = chartEntity(dataset, id, "hotel-chart");
    const state = stateOf(entity, { asOf: today });
    const basics = chartBasics(dataset, id, today);
    if (!state || !basics)
        return null;
    const program = named(dataset, state.program, today);
    const categories = state.pricing === "chart" ? (state.categories ?? {}) : {};
    const levels = levelsOf(categories);
    const cell = (v) => (typeof v === "number" ? points(v) : NOT_RECORDED);
    return {
        id,
        slug: slugOf(id),
        name: basics.name,
        program,
        pricing: state.pricing,
        levels,
        categories: Object.keys(categories).sort(categoryOrder).map((key) => ({ key, cells: levels.map((level) => priceCell(categories[key][level.key] ?? null)) })),
        dynamic: state.pricing === "dynamic" ? { floor: cell(state.dynamic?.floor), cap: cell(state.dynamic?.cap) } : null,
        notes: notesOf(state.notes, HOTEL_NOTES),
        summary: hotelSummary(program.name, state, Object.keys(categories).length, levels.length),
        basics,
        ...provenanceOf(dataset, id, today),
    };
}
function chartRows(dataset, kind, today) {
    return [...dataset.entities.values()]
        .filter((e) => e.kind === kind)
        .flatMap((e) => {
        const state = stateOf(e, { asOf: today });
        const basics = chartBasics(dataset, e.id, today);
        if (!state || !basics)
            return [];
        return [{ id: e.id, path: basics.path, name: basics.name, program: named(dataset, state.program, today), pricing: state.pricing, dynamicCarriers: state.dynamic_carriers?.length ?? 0, lastChanged: basics.lastChanged }];
    })
        .sort(byName);
}
export function chartsIndex(dataset, today) {
    return { award: chartRows(dataset, "award-chart", today), hotel: chartRows(dataset, "hotel-chart", today) };
}
