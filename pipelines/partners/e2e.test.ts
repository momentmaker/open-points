import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import { validate } from "../../src/validate.js";
import { buildWrites, diskStore } from "./records.js";

test("records built from a partner page pass the dataset's validation", () => {
  const root = mkdtempSync(join(tmpdir(), "partners-e2e-"));
  cpSync(join(import.meta.dirname, "../../data"), join(root, "data"), { recursive: true });
  const store = diskStore(join(root, "data"));
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const row = { partner: "Delta SkyMiles", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 }, transfer_time: null, quote: "Delta SkyMiles 1:1" };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row, to: "global/programs/delta-skymiles", proposal, url: "https://x" }], today: "2026-12-05", store });
  for (const [id, timeline] of writes) {
    const path = join(root, "data", `${id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatJson(timeline));
  }
  assert.deepEqual(validate(join(root, "data")), []);
});
