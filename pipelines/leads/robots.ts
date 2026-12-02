import type { Fetcher } from "../fetch/http.js";

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

export function parseRobots(text: string): RobotsRules {
  const rules: RobotsRules = { allow: [], disallow: [] };
  let agents: string[] = [];
  let inRules = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const [, field, value] = match;
    const key = field.toLowerCase();
    if (key === "user-agent") {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value.trim().toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      if (agents.includes("*") && value.trim() !== "") rules[key].push(value.trim());
    }
  }
  return rules;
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

export class RobotsGate {
  private readonly rules = new Map<string, Promise<RobotsRules>>();

  constructor(private readonly fetcher: Fetcher) {}

  async allowed(url: string): Promise<boolean> {
    const { origin, pathname, search } = new URL(url);
    if (!this.rules.has(origin)) {
      this.rules.set(
        origin,
        this.fetcher.get(`${origin}/robots.txt`).then((r) => (r.status === 200 ? parseRobots(r.body) : { allow: [], disallow: [] })),
      );
    }
    return isAllowed(await (this.rules.get(origin) as Promise<RobotsRules>), `${pathname}${search}`);
  }
}
