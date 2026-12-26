import { allianceBasics } from "./alliance.js";
import { carrierBasics } from "./carrier.js";
import { chartBasics } from "./chart.js";
import { entityBasics } from "./entity.js";
import { issuerBasics } from "./issuer.js";
import { programBasics } from "./program.js";
const BASICS = {
    card: (dataset, id, today) => entityBasics(dataset, id, today),
    program: programBasics,
    carrier: carrierBasics,
    alliance: allianceBasics,
    issuer: issuerBasics,
    "award-chart": chartBasics,
    "hotel-chart": chartBasics,
};
export function entityPages(dataset, today) {
    return [...dataset.entities.values()].flatMap((entity) => BASICS[entity.kind]?.(dataset, entity.id, today) ?? []);
}
