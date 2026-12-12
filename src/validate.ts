import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { formatJson } from "./canonical.js";
import { checkCharts } from "./chart-checks.js";
import { checkAirports, checkDates, checkIdentity, checkInitialNotFuture, checkMoneyCents, checkReferences, checkRuleCards, checkScope, checkUsCardCurrency } from "./checks.js";
import { loadDataset, type Entity, type Issue } from "./dataset.js";
import { localToday } from "./dates.js";
import { TIMELINE_KINDS } from "./kinds.js";
import { loadRedirects, redirectIssues } from "./redirects.js";
import { findOverlaps, replaySteps, type Audience, type Timeline } from "./replay.js";
import { createSchemaValidator, type SchemaValidator } from "./schema.js";

const AUDIENCES: Audience[] = ["new", "existing"];

function structuralIssues(entity: Entity, schemas: SchemaValidator): Issue[] {
  const at = (message: string): Issue => ({ file: entity.file, message });
  const fileIssues = schemas.validateFile(entity.kind, entity.json);
  if (fileIssues.length > 0) return fileIssues.map((i) => at(`schema: ${i.path} ${i.message}`));
  if (!TIMELINE_KINDS.has(entity.kind)) return [];

  const timeline = entity.json as Timeline;
  const issues: Issue[] = [];
  for (const audience of AUDIENCES) {
    const { steps, errors } = replaySteps(timeline, audience);
    issues.push(...errors.map((e) => at(`replay (${audience}): event "${e.eventKey}": ${e.message}`)));
    for (const step of steps.slice(1)) {
      issues.push(
        ...schemas
          .validateState(entity.kind, step.state)
          .map((i) => at(`state after event "${step.key}" (${audience}): ${i.path} ${i.message}`)),
      );
    }
  }
  for (const overlap of findOverlaps(timeline)) {
    issues.push(
      at(
        `event "${overlap.first}" can still be pending when event "${overlap.second}" is in effect on ${overlap.path}; narrow "${overlap.first}"'s window so it ends by "${overlap.second}"`,
      ),
    );
  }
  return issues;
}

function redirectFileIssues(dataDir: string, ids: ReadonlySet<string>): Issue[] {
  const root = dirname(dataDir);
  const file = "redirects.json";
  if (!existsSync(join(root, file))) return [{ file, message: "redirects.json is missing" }];
  try {
    return redirectIssues(loadRedirects(root), ids).map((message) => ({ file, message }));
  } catch (e) {
    return [{ file, message: (e as Error).message.replace(`${file}: `, "") }];
  }
}

export function validate(dataDir: string, opts: { today?: string } = {}): Issue[] {
  if (!existsSync(dataDir)) return [{ file: dataDir, message: "data directory not found" }];
  const { dataset, issues } = loadDataset(dataDir);
  const schemas = createSchemaValidator();
  const sound = new Map<string, Entity>();

  for (const entity of dataset.entities.values()) {
    if (entity.text !== formatJson(entity.json)) {
      issues.push({ file: entity.file, message: "not in canonical format; run `npm run format`" });
    }
    const found = structuralIssues(entity, schemas);
    issues.push(...found);
    if (found.length === 0) sound.set(entity.id, entity);
  }

  const checked = { entities: sound };
  issues.push(...checkIdentity(checked), ...checkDates(checked), ...checkInitialNotFuture(checked, opts.today ?? localToday()), ...checkMoneyCents(checked), ...checkUsCardCurrency(checked), ...checkReferences(checked, dataset), ...checkRuleCards(checked), ...checkAirports(checked), ...checkCharts(checked));
  const graphIsSound = [...dataset.entities.values()].every((e) => (e.kind !== "program" && e.kind !== "transfer") || sound.has(e.id));
  if (graphIsSound) issues.push(...checkScope(checked));
  issues.push(...redirectFileIssues(dataDir, new Set(dataset.entities.keys())));
  return issues.sort((a, b) => a.file.localeCompare(b.file) || a.message.localeCompare(b.message));
}
