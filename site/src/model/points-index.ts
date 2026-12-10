import type { Dataset } from "../../../src/dataset.js";
import type { CardStatus } from "./view.js";
import type { ReachIndex } from "./award-tool.js";
import type { PointsIndex, PointsProgram, PointsTransfer } from "./points-tool.js";
import { named } from "./entity.js";
import { programView, slugOf, statesOf, windowText, type ProgramView } from "./program.js";
import { programType, ratioGroups, transferLines, type TransferLine } from "./transfers.js";

const cardKey = (id: string) => id.split("/").slice(2).join("/");

export function transferRecord(line: TransferLine): PointsTransfer {
  return {
    to: slugOf(line.to.id),
    ratio: line.ratio,
    ratioByCard: Object.fromEntries(line.ratioByCard.map((r) => [cardKey(r.card.id), r.ratio])),
    onlyCards: line.requiresAnyCard ? line.requiresAnyCard.map((card) => cardKey(card.id)).sort() : null,
    cardRuleRecorded: line.cardRuleRecorded,
    time: line.transferTime,
    minimum: line.minimum,
    fee: line.fee,
  };
}

function programRecord(view: ProgramView): PointsProgram {
  const bookable = view.bookable;
  return {
    name: view.name,
    path: view.basics.path,
    type: view.type,
    out: view.transfersOut.map(transferRecord),
    alliance: bookable?.alliance ? slugOf(bookable.alliance.id) : null,
    allianceAirlines: (bookable?.allianceAirlines ?? []).map((c) => slugOf(c.id)),
    partners: bookable === null ? [] : bookable.partners === null ? null : bookable.partners.map((c) => slugOf(c.id)),
    operator: view.operator ? slugOf(view.operator.id) : null,
    leaving: Object.fromEntries([...(bookable?.allianceAirlines ?? []), ...(bookable?.partners ?? [])].flatMap((c) => (c.ends ? [[slugOf(c.id), windowText(c.ends)]] : []))),
  };
}

export function pointsIndex(dataset: Dataset, today: string): PointsIndex {
  const programs: PointsIndex["programs"] = {};
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "program") continue;
    const view = programView(dataset, entity.id, today);
    if (view) programs[slugOf(entity.id)] = programRecord(view);
  }
  for (const [slug, program] of Object.entries(programs)) {
    for (const transfer of program.out) {
      if (!Object.hasOwn(programs, transfer.to)) throw new Error(`${slug} transfers to "${transfer.to}", which has no program record as of ${today}`);
    }
  }

  const alliances: PointsIndex["alliances"] = {};
  const allianceOfCarrier = new Map<string, string>();
  for (const [id, state] of statesOf(dataset, "alliance", today)) {
    const { name, path } = named(dataset, id, today);
    alliances[slugOf(id)] = { name, path };
    for (const member of Object.keys(state.members ?? {}).sort()) if (!allianceOfCarrier.has(member)) allianceOfCarrier.set(member, slugOf(id));
  }

  const carriers: PointsIndex["carriers"] = {};
  for (const [id] of statesOf(dataset, "carrier", today)) {
    const { name, path } = named(dataset, id, today);
    carriers[slugOf(id)] = { name, path, alliance: allianceOfCarrier.get(slugOf(id)) ?? null };
  }

  const cards: PointsIndex["cards"] = {};
  for (const [id, state] of statesOf(dataset, "card", today)) {
    const program = slugOf(state.program);
    if (!Object.hasOwn(programs, program)) continue;
    const { name, path } = named(dataset, id, today);
    const issuer = named(dataset, state.issuer, today);
    cards[cardKey(id)] = { name, path, program, status: state.status as CardStatus, issuer: slugOf(issuer.id), issuerName: issuer.name };
  }
  return { today, programs, carriers, alliances, cards };
}

export function reachIndex(dataset: Dataset, today: string): ReachIndex {
  const reach: ReachIndex = {};
  for (const line of transferLines(dataset, today)) {
    if (line.status !== "active" || line.fromType !== "bank" || programType(dataset, line.to.id, today) !== "airline") continue;
    const record = transferRecord(line);
    const otherRatios = ratioGroups(line).map((group) => ({ ratio: group.ratio, cards: group.cards.map((card) => card.name) }));
    const entry = { bank: line.from.id, name: line.from.name, path: line.from.path, ratio: record.ratio, onlyCards: record.onlyCards, cardRuleRecorded: record.cardRuleRecorded, otherRatios };
    reach[line.to.id] = [...(reach[line.to.id] ?? []), entry];
  }
  return reach;
}
