import type { DateSpec } from "../../src/dates.js";
import { snapshotDate, type Snapshot } from "../wayback/wayback.js";

export type Verdict = "old" | "new" | "unknown";

export interface Narrowed {
  lastOld: Snapshot;
  firstNew: Snapshot;
  probes: number;
}

export async function bisect(opts: {
  all: Snapshot[];
  lastOld: Snapshot;
  firstNew: Snapshot;
  probe: (s: Snapshot) => Promise<Verdict>;
  maxProbes?: number;
}): Promise<Narrowed> {
  const maxProbes = opts.maxProbes ?? 4;
  let { lastOld, firstNew } = opts;
  let candidates = opts.all.filter((s) => s.timestamp > lastOld.timestamp && s.timestamp < firstNew.timestamp);
  let probes = 0;
  while (candidates.length > 0 && probes < maxProbes) {
    const mid = Math.floor(candidates.length / 2);
    const snapshot = candidates[mid];
    probes += 1;
    const verdict = await opts.probe(snapshot);
    if (verdict === "old") {
      lastOld = snapshot;
      candidates = candidates.slice(mid + 1);
    } else if (verdict === "new") {
      firstNew = snapshot;
      candidates = candidates.slice(0, mid);
    } else {
      candidates = [...candidates.slice(0, mid), ...candidates.slice(mid + 1)];
    }
  }
  return { lastOld, firstNew, probes };
}

export function changeWindow(n: Pick<Narrowed, "lastOld" | "firstNew">): DateSpec {
  const notBefore = snapshotDate(n.lastOld);
  const notAfter = snapshotDate(n.firstNew);
  return notBefore === notAfter ? notAfter : { not_before: notBefore, not_after: notAfter };
}

export function observedWindow(lastOld: { date: string; dataFrom: string }, firstNew: { date: string; dataUntil: string }): DateSpec {
  const notBefore = lastOld.dataFrom < lastOld.date ? lastOld.dataFrom : lastOld.date;
  const notAfter = firstNew.dataUntil > firstNew.date ? firstNew.dataUntil : firstNew.date;
  return notBefore === notAfter ? notAfter : { not_before: notBefore, not_after: notAfter };
}
