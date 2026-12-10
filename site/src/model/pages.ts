import type { Dataset } from "../../../src/dataset.js";
import type { Kind } from "../../../src/kinds.js";
import { allianceBasics } from "./alliance.js";
import { carrierBasics } from "./carrier.js";
import { chartBasics } from "./chart.js";
import { entityBasics, type EntityBasics } from "./entity.js";
import { issuerBasics } from "./issuer.js";
import { programBasics } from "./program.js";

const BASICS: Readonly<Partial<Record<Kind, (dataset: Dataset, id: string, today: string) => EntityBasics | null>>> = {
  card: (dataset, id, today) => entityBasics(dataset, id, today),
  program: programBasics,
  carrier: carrierBasics,
  alliance: allianceBasics,
  issuer: issuerBasics,
  "award-chart": chartBasics,
  "hotel-chart": chartBasics,
};

export function entityPages(dataset: Dataset, today: string): EntityBasics[] {
  return [...dataset.entities.values()].flatMap((entity) => BASICS[entity.kind]?.(dataset, entity.id, today) ?? []);
}
