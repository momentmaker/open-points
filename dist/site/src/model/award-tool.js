import { awardOptions, CABINS } from "../../../src/awards.js";
import { isValidFullDate } from "../../../src/dates.js";
import { airportIndex } from "../../../src/geo.js";
import { canBook } from "../../../src/routes.js";
import { stateOf } from "../../../src/state.js";
import { date, plural, points } from "../lib/format.js";
import { capitalized, keyLabel } from "../lib/key-label.js";
import { cardRuleUnrecorded, onlyCardsLead, sourceKindText } from "../lib/labels.js";
import { listParam } from "../lib/url-state.js";
import { entityName } from "./names.js";
import { entityPath } from "./paths.js";
export const AWARD_PARAMS = ["from", "to", "via", "cabin", "carrier", "date"];
export const CHART_PRICE_LABEL = "Chart price; check availability with the program. A price here doesn't mean a seat is available.";
const NAMED_FROM = "award tool";
const CABIN_WORDS = { economy: "economy", premium: "premium economy", business: "business class", first: "first class" };
export function airportCodes(dataset) {
    return new Set(airportIndex(dataset).keys());
}
function carrierIata(dataset, today) {
    const out = [];
    for (const entity of dataset.entities.values()) {
        if (entity.kind !== "carrier")
            continue;
        const iata = stateOf(entity, { asOf: today })?.iata;
        if (typeof iata === "string")
            out.push([iata.toUpperCase(), entity.id]);
    }
    return out;
}
export function carrierCodes(dataset, today) {
    return new Map(carrierIata(dataset, today));
}
export function carrierOptions(dataset, today) {
    return carrierIata(dataset, today)
        .map(([code, id]) => ({ code, name: entityName(dataset, id, today, NAMED_FROM) }))
        .sort((a, b) => a.name.localeCompare(b.name, "en-US") || a.code.localeCompare(b.code));
}
function airportField(raw, label, airports, errors) {
    const value = raw?.trim() ?? "";
    if (value === "") {
        errors.push(`Enter the airport you fly ${label.toLowerCase()}.`);
        return null;
    }
    const code = value.toUpperCase();
    if (airports.has(code))
        return code;
    errors.push(`${label}: We don't have an airport with code ${value}.`);
    return null;
}
function cabinField(raw, errors) {
    const value = raw?.trim() ?? "";
    const cabin = CABINS.find((c) => c === value.toLowerCase());
    if (cabin)
        return cabin;
    errors.push(value === "" ? "Pick a cabin." : `Cabin: We don't know a cabin called "${value}". Pick economy, premium, business or first.`);
    return null;
}
function dateField(raw, errors) {
    const value = raw?.trim() ?? "";
    if (value === "" || isValidFullDate(value))
        return value === "" ? null : value;
    errors.push(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `Date: ${value} isn't a real date.` : `Date must be YYYY-MM-DD (you gave "${value}").`);
    return null;
}
export function parseAwardForm(params, airports, carriers) {
    const errors = [];
    const from = airportField(params.from, "From", airports, errors);
    const to = airportField(params.to, "To", airports, errors);
    if (from !== null && from === to)
        errors.push("From and to are the same airport.");
    const via = [];
    for (const raw of listParam(params.via)) {
        const code = raw.toUpperCase();
        if (!airports.has(code))
            errors.push(`Connections: We don't have an airport with code ${raw}.`);
        else if (code === from || code === to)
            errors.push(`Connections: ${code} is already the from or to airport.`);
        else if (!via.includes(code))
            via.push(code);
    }
    const cabin = cabinField(params.cabin, errors);
    const codes = [...new Set(listParam(params.carrier).map((c) => c.toUpperCase()))];
    if (codes.length === 0)
        errors.push("Pick the airline that operates the flight.");
    const carrierIds = [];
    for (const code of codes) {
        const id = carriers.get(code);
        if (id)
            carrierIds.push(id);
        else
            errors.push(`Airline: We don't track an airline with code ${code}.`);
    }
    const travelDate = dateField(params.date, errors);
    if (errors.length > 0 || from === null || to === null || cabin === null)
        return { errors };
    return { form: { from, to, via, cabin, carriers: carrierIds, date: travelDate } };
}
export function resolveAward(params, unknown, airports, carriers) {
    const ignored = unknown.length > 0 ? [`Ignoring unknown parameters: ${unknown.join(", ")}.`] : [];
    const blank = AWARD_PARAMS.every((key) => (params[key] ?? "").trim() === "");
    if (blank)
        return { form: null, messages: ignored };
    const parsed = parseAwardForm(params, airports, carriers);
    return "form" in parsed ? { form: parsed.form, messages: ignored } : { form: null, messages: [...parsed.errors, ...ignored] };
}
function unitWord(unit) {
    if (unit.kind === "currency")
        return unit.currency;
    return unit.kind === "named" ? unit.name : "points";
}
function amount(value, unit) {
    const number = typeof value === "number" ? points(value) : `${points(value.min)}–${points(value.max)}`;
    return `${number} ${unitWord(unit)}`;
}
const ENTITY_ID = /\b[a-z]{2,6}\/[a-z0-9-]+\/[a-z0-9-]+(?:\/[a-z0-9-]+)?\b/g;
function withoutIds(dataset, text, today) {
    return text
        .replace(/ in [a-z]{2,6}\/award-charts\/[a-z0-9-]+/g, "")
        .replace(ENTITY_ID, (id) => (dataset.entities.has(id) ? entityName(dataset, id, today, NAMED_FROM) : "a recorded entry"));
}
const isoDate = (text) => (isValidFullDate(text) ? date(text) : text);
// awardPrice appends where it looked ("(Saver tier, peak table)") and, when seasons differ, "; give a travel date".
function splitHints(detail) {
    const match = /^(.*?)((?: \([^()]*\))?(?:; give a travel date)?)$/.exec(detail);
    return { core: match?.[1] ?? detail, hints: match?.[2] ?? "" };
}
function noRowText(dataset, core, today) {
    const row = /^no row for (.+) → (.+) at (\d+) miles$/.exec(core);
    if (row)
        return `No row for ${row[1]} → ${row[2]} at ${points(Number(row[3]))} miles`;
    const table = /^no (own-flight|partner) table(?: for (\d{4}-\d{2}-\d{2}))? in \S+$/.exec(core);
    if (table)
        return `No ${table[1]} table ${table[2] ? `for ${isoDate(table[2])}` : "on this chart"}`;
    const connections = /^this chart's (.+) prices a trip with connections differently/.exec(core);
    if (connections)
        return `Connections change the price on this chart's ${connections[1]}; price it without connections or check with the program`;
    const tierDate = /^the (.+) tier has no table for (\d{4}-\d{2}-\d{2})/.exec(core);
    if (tierDate)
        return `The ${tierDate[1]} tier has no table for ${isoDate(tierDate[2])}`;
    return capitalized(withoutIds(dataset, core, today));
}
function unknownText(dataset, quote, today, chartRecorded) {
    if (quote.reason === "no-chart")
        return chartRecorded ? "The chart we've recorded doesn't say how it prices" : "No published chart we've recorded";
    const { core, hints } = splitHints(quote.detail);
    if (quote.reason === "no-zone") {
        const code = /^(\S+) is in no zone/.exec(core)?.[1];
        return `Zone not recorded for ${code ?? "an airport on this trip"}${hints}`;
    }
    if (quote.reason === "no-price")
        return `Price not recorded${hints}`;
    return `${noRowText(dataset, core, today)}${hints}`;
}
function surchargeText(surcharges) {
    const typical = surcharges.typical_usd === null ? "" : `, about $${points(surcharges.typical_usd)}`;
    return `Carrier surcharges: ${surcharges.level ?? "not recorded"}${typical}`;
}
function pricedDetail(quote) {
    const trip = quote.halved ? "One way (half the round-trip price)" : quote.trip === "one-way" ? "One way" : "Round trip: this chart has no one-way price for this trip";
    const tiers = (quote.tiers ?? []).map((tier) => `${tier.name}: ${amount(tier.points, quote.unit)}`);
    const season = quote.season ? [`${keyLabel(quote.season)} season`] : [];
    const zones = quote.zones?.from && quote.zones.to ? [`Zones: ${quote.zones.from} → ${quote.zones.to}`] : [];
    const edge = quote.near_band_edge ? ["The distance is close to the edge of a distance band, so the program may price it in the next band"] : [];
    return [trip, ...tiers, ...season, ...zones, ...edge, surchargeText(quote.surcharges)];
}
function dynamicPrice(quote) {
    const bounds = [quote.floor === null ? null : `from ${amount(quote.floor, quote.unit)}`, quote.cap === null ? null : `up to ${amount(quote.cap, quote.unit)}`];
    return ["Priced dynamically", ...bounds.filter((b) => b !== null)].join(", ");
}
function hostOf(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    }
    catch {
        return url;
    }
}
function sourceRows(sources) {
    const unique = [...new Map(sources.map((s) => [s.url, s])).values()];
    return unique.map((s) => ({ label: `${hostOf(s.url)} · ${sourceKindText(s.kind)}, accessed ${isoDate(s.accessed)}`, url: s.url }));
}
const lastRead = (sources) => sources.filter((s) => s.type === "primary").map((s) => s.accessed).sort().at(-1) ?? null;
const verifiedText = (iso) => (iso === null ? null : `Last read from the program's own pages on ${isoDate(iso)}`);
function bankNote(entry) {
    const gate = !entry.cardRuleRecorded ? cardRuleUnrecorded() : entry.onlyCards !== null ? `${onlyCardsLead()}some` : null;
    const others = entry.otherRatios.map((other) => `${other.ratio} with ${other.cards.join(", ")}`);
    const parts = [gate, ...others].filter((part) => part !== null);
    return parts.length > 0 ? parts.join("; ") : null;
}
function bankRows(reach, program) {
    return (reach[program] ?? [])
        .map((entry) => ({ name: entry.name, path: entry.path, ratio: entry.ratio, note: bankNote(entry) }))
        .sort((a, b) => a.name.localeCompare(b.name, "en-US"));
}
const chartIdOf = (program) => `global/award-charts/${program.slice(program.lastIndexOf("/") + 1)}`;
function chartPathOf(dataset, program, today) {
    const id = chartIdOf(program);
    const chart = dataset.entities.get(id);
    return chart?.kind === "award-chart" && stateOf(chart, { asOf: today }) !== null ? entityPath(id) : null;
}
export function quoteRow(dataset, quote, today, reach) {
    const base = {
        program: { id: quote.program, name: entityName(dataset, quote.program, today, NAMED_FROM), path: entityPath(quote.program) },
        chartPath: chartPathOf(dataset, quote.program, today),
    };
    if (quote.status === "priced") {
        const price = `${amount(quote.points, quote.unit)}${quote.trip === "round-trip" ? " round trip" : ""}`;
        return { ...base, kind: "priced", price, detail: pricedDetail(quote), sources: sourceRows(quote.sources), verified: verifiedText(quote.verified_as_of), banks: bankRows(reach, quote.program) };
    }
    if (quote.status === "dynamic") {
        return { ...base, kind: "dynamic", price: dynamicPrice(quote), detail: [], sources: sourceRows(quote.sources), verified: verifiedText(lastRead(quote.sources)), banks: bankRows(reach, quote.program) };
    }
    if (quote.status === "not-bookable") {
        const detail = quote.reason === "carrier" ? "This program doesn't book this airline" : "This program doesn't offer this cabin on this trip";
        return { ...base, kind: "unknown", price: "Not bookable", detail: [detail], sources: [], verified: null, banks: [] };
    }
    return { ...base, kind: "unknown", price: "Unknown", detail: [unknownText(dataset, quote, today, base.chartPath !== null)], sources: [], verified: null, banks: [] };
}
export function carrierLabel(dataset, id, today) {
    const name = entityName(dataset, id, today, NAMED_FROM);
    const iata = stateOf(dataset.entities.get(id), { asOf: today })?.iata;
    return { name, label: iata ? `${name} (${iata})` : name };
}
function anyProgramBooks(dataset, carrier, today) {
    return [...dataset.entities.values()].some((e) => e.kind === "program" && canBook(dataset, e.id, carrier, { asOf: today }));
}
const SEASON_RANGE = "Depends on the season; add a travel date to narrow it";
const tripRank = (quote) => (quote.status !== "priced" ? 2 : quote.trip === "round-trip" ? 1 : 0);
function seasonalRange(dataset, quote, today) {
    if (quote.status !== "priced" || typeof quote.points === "number" || quote.tiers !== null)
        return false;
    const chart = dataset.entities.get(chartIdOf(quote.program));
    const state = chart ? stateOf(chart, { asOf: today }) : null;
    return (state?.tables ?? []).some((table) => table.season !== null);
}
export function awardResults(dataset, form, today, reach) {
    return form.carriers.map((carrier) => {
        const { name, label } = carrierLabel(dataset, carrier, today);
        const request = { from: form.from, to: form.to, via: form.via, cabin: form.cabin, carrier, ...(form.date === null ? {} : { date: form.date }) };
        const rows = awardOptions(dataset, request, { asOf: today })
            .map((quote, i) => ({ quote, i }))
            .sort((a, b) => tripRank(a.quote) - tripRank(b.quote) || a.i - b.i)
            .map(({ quote }) => {
            const row = quoteRow(dataset, quote, today, reach);
            if (form.date === null && seasonalRange(dataset, quote, today))
                row.detail.splice(1, 0, SEASON_RANGE);
            return row;
        });
        let none = null;
        if (rows.length === 0) {
            none = anyProgramBooks(dataset, carrier, today)
                ? `The programs we track that book ${name} don't offer ${CABIN_WORDS[form.cabin]} on this trip.`
                : `No program we track can book ${name}.`;
        }
        return { carrier: label, rows, none };
    });
}
export function awardSummary(groups) {
    const programs = groups.reduce((sum, group) => sum + group.rows.length, 0);
    return `Prices for ${plural(groups.length, "airline")}: ${programs === 0 ? "no programs" : plural(programs, "program")}`;
}
