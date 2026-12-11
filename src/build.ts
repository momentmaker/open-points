import { formatJson } from "./canonical.js";
import { datasetFileText } from "./dataset-file.js";
import { stateOf, type Dataset } from "./dataset.js";
import { TIMELINE_KINDS } from "./kinds.js";
import type { Redirects } from "./redirects.js";
import { isVerifiedAsOf, type Timeline } from "./replay.js";

type State = Record<string, unknown>;

function englishName(state: State): string | null {
  const name = state.name as { en?: string } | undefined;
  return name?.en ?? null;
}

function indexName(dataset: Dataset, kind: string, state: State): string | null {
  if (kind === "airports") return "Airports";
  if (kind !== "award-chart" && kind !== "hotel-chart") return englishName(state);
  const program = dataset.entities.get(state.program as string);
  const name = program ? englishName((stateOf(program) ?? {}) as State) : null;
  return name ? `${name} award chart` : null;
}

export function buildOutputs(
  dataset: Dataset,
  today: string,
  extra?: { version: string; redirects: Redirects },
): Map<string, string> {
  const files = new Map<string, string>();
  const index: unknown[] = [];
  const graph = {
    as_of: today,
    programs: [] as unknown[],
    transfers: [] as unknown[],
    carriers: [] as unknown[],
    alliances: [] as unknown[],
  };

  for (const id of [...dataset.entities.keys()].sort()) {
    const entity = dataset.entities.get(id);
    if (!entity) continue;
    const state = stateOf(entity, { asOf: today, audience: "new" });
    if (!state) continue;
    const timeline = TIMELINE_KINDS.has(entity.kind);
    const verified = timeline && isVerifiedAsOf(entity.json as Timeline, today, "new");
    const verifiedField = timeline ? { verified } : {};

    files.set(`current/${id}.json`, formatJson({ id, as_of: today, ...verifiedField, state }));
    index.push({
      id,
      kind: entity.kind,
      country: id.split("/")[0],
      name: indexName(dataset, entity.kind, state),
      status: typeof state.status === "string" ? state.status : null,
      ...verifiedField,
    });

    if (entity.kind === "program") graph.programs.push({ id, type: state.type, operator: state.operator, verified });
    if (entity.kind === "carrier") graph.carriers.push({ id, iata: state.iata, program: state.program, verified });
    if (entity.kind === "alliance") {
      const members = Object.keys(state.members as object)
        .sort()
        .map((slug) => `global/carriers/${slug}`);
      graph.alliances.push({ id, members, verified });
    }
    if (entity.kind === "transfer" && state.status === "active") {
      graph.transfers.push({
        id,
        from: state.from,
        to: state.to,
        ratio: state.ratio,
        ratio_by_card: state.ratio_by_card,
        block_bonus: state.block_bonus,
        requires_any_card: state.requires_any_card,
        verified,
      });
    }
  }

  files.set("index.json", formatJson({ generated: today, entities: index }));
  files.set("graph.json", formatJson(graph));
  if (extra) {
    const entities = Object.fromEntries([...dataset.entities].map(([id, entity]) => [id, entity.json]));
    files.set("dataset.json", datasetFileText({ version: extra.version, today, entities, redirects: extra.redirects }));
  }
  return files;
}
