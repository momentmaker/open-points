import { USER_AGENT, type Fetcher } from "../fetch/http.js";

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

interface Group {
  agents: string[];
  rules: RobotsRules;
}

export const ROBOTS_AGENT = USER_AGENT.split("/")[0].toLowerCase();

function groupsOf(text: string): Group[] {
  const groups: Group[] = [];
  let group: Group | undefined;
  let inRules = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const [, field, value] = match;
    const key = field.toLowerCase();
    if (key === "user-agent") {
      if (!group || inRules) {
        group = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(group);
      }
      inRules = false;
      group.agents.push(value.trim().toLowerCase());
    } else if ((key === "allow" || key === "disallow") && group) {
      inRules = true;
      if (value.trim() !== "") group.rules[key].push(value.trim());
    }
  }
  return groups;
}

// RFC 9309: a crawler follows the groups naming it, and only falls back to "*" when none do.
export function parseRobots(text: string, agent = ROBOTS_AGENT): RobotsRules {
  const groups = groupsOf(text);
  const ours = groups.filter((g) => g.agents.includes(agent));
  const chosen = ours.length > 0 ? ours : groups.filter((g) => g.agents.includes("*"));
  return {
    allow: chosen.flatMap((g) => g.rules.allow),
    disallow: chosen.flatMap((g) => g.rules.disallow),
  };
}

function toRegex(rule: string): RegExp {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule).replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

export function isAllowed(rules: RobotsRules, path: string): boolean {
  const best = (list: string[]) => Math.max(-1, ...list.filter((r) => toRegex(r).test(path)).map((r) => r.length));
  return best(rules.allow) >= best(rules.disallow);
}

const ALLOW_ALL: RobotsRules = { allow: [], disallow: [] };

export class RobotsUnavailableError extends Error {
  constructor(detail: string) {
    super(`robots.txt unavailable (${detail})`);
  }
}

// RFC 9309 §2.3.1: a missing or forbidden robots.txt allows everything; a rate-limited, failing or
// unreachable one allows nothing, so the gate refuses with a reason instead of answering.
function rulesFor(response: { status: number; body: string }): RobotsRules {
  if (response.status === 200) return parseRobots(response.body);
  if (response.status === 429 || response.status >= 500) throw new RobotsUnavailableError(`HTTP ${response.status}`);
  return ALLOW_ALL;
}

function unreachable(error: unknown): never {
  throw new RobotsUnavailableError(error instanceof Error ? error.message : String(error));
}

export class RobotsGate {
  private readonly rules = new Map<string, Promise<RobotsRules>>();

  constructor(private readonly fetcher: Fetcher) {}

  async allowed(url: string): Promise<boolean> {
    const { origin, pathname, search } = new URL(url);
    if (!this.rules.has(origin)) {
      this.rules.set(
        origin,
        this.fetcher.get(`${origin}/robots.txt`).then(rulesFor, unreachable),
      );
    }
    return isAllowed(await (this.rules.get(origin) as Promise<RobotsRules>), `${pathname}${search}`);
  }
}
