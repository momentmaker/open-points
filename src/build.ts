import { formatJson } from "./canonical.js";
import { stateOf, type Dataset } from "./dataset.js";

type State = Record<string, unknown>;

function englishName(state: State): string | null {
  const name = state.name as { en?: string } | undefined;
  return name?.en ?? null;
}

export function buildOutputs(dataset: Dataset, today: string): Map<string, string> {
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

    files.set(`current/${id}.json`, formatJson({ id, as_of: today, state }));
    index.push({
      id,
      kind: entity.kind,
      country: id.split("/")[0],
      name: englishName(state),
      status: typeof state.status === "string" ? state.status : null,
    });

    if (entity.kind === "program") graph.programs.push({ id, type: state.type, operator: state.operator });
    if (entity.kind === "carrier") graph.carriers.push({ id, iata: state.iata, program: state.program });
    if (entity.kind === "alliance") {
      const members = Object.keys(state.members as object)
        .sort()
        .map((slug) => `global/carriers/${slug}`);
      graph.alliances.push({ id, members });
    }
    if (entity.kind === "transfer" && state.status === "active") {
      graph.transfers.push({
        id,
        from: state.from,
        to: state.to,
        ratio: state.ratio,
        block_bonus: state.block_bonus,
        requires_any_card: state.requires_any_card,
      });
    }
  }

  files.set("index.json", formatJson({ generated: today, entities: index }));
  files.set("graph.json", formatJson(graph));
  return files;
}
