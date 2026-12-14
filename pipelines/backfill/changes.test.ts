import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, detectChanges, firstEstablished, sameIgnoringWording } from "./changes.js";
import { fee, obs, rate } from "./fixtures.js";

const T = ["20190101000000", "20190401000000", "20190701000000", "20191001000000", "20200101000000"];

test("an unknown reading between two equal values is not a change", () => {
  const series = [obs(T[0], { "/annual_fee": fee(45000) }), obs(T[1], {}), obs(T[2], { "/annual_fee": fee(45000) })];
  assert.deepEqual(detectChanges(series), []);
});

test("a value seen in one snapshot only is noise", () => {
  const series = [45000, 99900, 45000, 45000].map((amount, i) => obs(T[i], { "/annual_fee": fee(amount) }));
  assert.deepEqual(detectChanges(series), []);
});

test("a lasting change is reported between the nearest readings", () => {
  const series = [
    obs(T[0], { "/annual_fee": fee(45000) }),
    obs(T[1], { "/annual_fee": fee(45000) }),
    obs(T[2], {}),
    obs(T[3], { "/annual_fee": fee(55000) }),
    obs(T[4], { "/annual_fee": fee(55000) }),
  ];
  assert.deepEqual(detectChanges(series), [
    { path: "/annual_fee", op: "set", from: fee(45000), to: fee(55000), before: 1, after: 3 },
  ]);
});

test("a change in the newest snapshot counts", () => {
  const series = [55000, 55000, 79500].map((amount, i) => obs(T[i], { "/annual_fee": fee(amount) }));
  assert.equal(detectChanges(series)[0].after, 2);
});

test("an earn rate that appears is an add and one that goes away is a remove", () => {
  const series = [
    obs(T[0], { "/earn/dining": rate("dining", 2), "/earn/other": rate("other", 1) }),
    obs(T[1], { "/earn/dining": rate("dining", 2), "/earn/other": rate("other", 1) }),
    obs(T[2], { "/earn/dining": rate("dining", 2), "/earn/other": rate("other", 1), "/earn/travel": rate("travel", 3) }),
    obs(T[3], { "/earn/dining": rate("dining", 2), "/earn/travel": rate("travel", 3) }),
    obs(T[4], { "/earn/dining": rate("dining", 2), "/earn/travel": rate("travel", 3) }),
  ];
  assert.deepEqual(
    detectChanges(series).map((c) => [c.path, c.op, c.before, c.after]),
    [
      ["/earn/travel", "add", 1, 2],
      ["/earn/other", "remove", 2, 3],
    ],
  );
});

test("a snapshot that lists no earn rates doesn't make rates disappear", () => {
  const series = [
    obs(T[0], { "/earn/dining": rate("dining", 3) }),
    obs(T[1], { "/annual_fee": fee(55000) }, false),
    obs(T[2], { "/earn/dining": rate("dining", 3) }),
  ];
  assert.deepEqual(detectChanges(series), []);
});

test("classify says which side of a change a snapshot is on", () => {
  const change = { path: "/annual_fee", op: "set" as const, from: fee(45000), to: fee(55000), before: 0, after: 1 };
  assert.equal(classify(obs(T[0], { "/annual_fee": fee(45000) }), change), "old");
  assert.equal(classify(obs(T[0], { "/annual_fee": fee(55000) }), change), "new");
  assert.equal(classify(obs(T[0], {}), change), "unknown");
  assert.equal(classify(null, change), "unknown");
});

test("classify treats a missing rate on a page that lists rates as the old side of an add", () => {
  const change = { path: "/earn/travel", op: "add" as const, to: rate("travel", 3), before: 0, after: 1 };
  assert.equal(classify(obs(T[0], { "/earn/dining": rate("dining", 2) }), change), "old");
  assert.equal(classify(obs(T[0], { "/annual_fee": fee(1) }, false), change), "unknown");
});

test("a misread first reading is not taken as the starting value", () => {
  const series = [99900, 45000, 45000].map((amount, i) => obs(T[i], { "/annual_fee": fee(amount) }));
  assert.deepEqual(detectChanges(series), []);
  assert.deepEqual(firstEstablished(series, "/annual_fee"), { index: 1, value: fee(45000), present: true });
});

test("an earn rate missed on the first page that lists rates is not an add", () => {
  const series = [
    obs(T[0], { "/earn/dining": rate("dining", 3) }),
    obs(T[1], { "/earn/dining": rate("dining", 3), "/earn/travel": rate("travel", 3) }),
    obs(T[2], { "/earn/dining": rate("dining", 3), "/earn/travel": rate("travel", 3) }),
  ];
  assert.deepEqual(detectChanges(series), []);
});

test("a reworded earn rate that pays the same is not a change", () => {
  const reworded = { ...rate("dining", 3), label: "3x points on dining worldwide" };
  const series = [
    obs(T[0], { "/earn/dining": rate("dining", 3) }),
    obs(T[1], { "/earn/dining": reworded }),
    obs(T[2], { "/earn/dining": reworded }),
    obs(T[3], { "/earn/dining": { ...rate("dining", 4), label: "4x on dining" } }),
    obs(T[4], { "/earn/dining": { ...rate("dining", 4), label: "4x on dining" } }),
  ];
  const changes = detectChanges(series);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].from, rate("dining", 3));
});

test("recording a cap group for the first time is not a change", () => {
  const base = rate("dining", 2);
  assert.equal(sameIgnoringWording({ ...base, cap_group: null }, { ...base, cap_group: "cap-2500000-year" }), true);
  assert.equal(sameIgnoringWording({ ...base, cap_group: "cap-2500000-year" }, { ...base, cap_group: null }), true);
});

test("two different recorded cap groups are a change", () => {
  const base = rate("dining", 2);
  assert.equal(sameIgnoringWording({ ...base, cap_group: "cap-1-year" }, { ...base, cap_group: "cap-2-year" }), false);
});

test("an unrecorded cap group does not hide a change in another field", () => {
  const base = rate("dining", 2);
  assert.equal(sameIgnoringWording({ ...base, cap_group: null }, { ...rate("dining", 3), cap_group: "cap-1-year" }), false);
});

test("an earn rate read as any-channel in one snapshot and direct in the next is not a change", () => {
  const base = rate("hotels", 10);
  assert.equal(sameIgnoringWording({ ...base, channel: "any" }, { ...base, channel: "direct" }), true);
  assert.equal(sameIgnoringWording({ ...base, channel: "direct" }, { ...base, channel: "any" }), true);
});

test("an earn rate that moves to the travel portal is a change", () => {
  const base = rate("hotels", 10);
  assert.equal(sameIgnoringWording({ ...base, channel: "any" }, { ...base, channel: "portal" }), false);
  assert.equal(sameIgnoringWording({ ...base, channel: "direct" }, { ...base, channel: "portal" }), false);
});

test("a channel flip doesn't hide a change in points", () => {
  assert.equal(sameIgnoringWording({ ...rate("hotels", 10), channel: "any" }, { ...rate("hotels", 12), channel: "direct" }), false);
});

const T6 = [...T, "20200401000000"];
const series = (readings: Record<string, unknown>[]) => readings.map((values, i) => obs(T6[i], { "/earn/other": rate("other", 1), ...values }));

test("an earn rate that goes missing and comes back unchanged was misread, not removed and re-added", () => {
  const dining = rate("dining", 3);
  const reworded = { ...dining, label: "3x points at restaurants" };
  const readings = series([{ "/earn/dining": dining }, { "/earn/dining": dining }, {}, {}, { "/earn/dining": reworded }, { "/earn/dining": reworded }]);
  assert.deepEqual(detectChanges(readings), []);
});

test("an earn rate that goes missing for good is still a removal", () => {
  const dining = rate("dining", 3);
  const readings = series([{ "/earn/dining": dining }, { "/earn/dining": dining }, {}, {}]);
  assert.deepEqual(detectChanges(readings).map((c) => [c.path, c.op, c.before, c.after]), [["/earn/dining", "remove", 1, 2]]);
});

test("an earn rate that comes back paying something else is a removal and an add", () => {
  const readings = series([{ "/earn/dining": rate("dining", 3) }, { "/earn/dining": rate("dining", 3) }, {}, {}, { "/earn/dining": rate("dining", 4) }, { "/earn/dining": rate("dining", 4) }]);
  assert.deepEqual(
    detectChanges(readings).map((c) => [c.path, c.op, c.before, c.after]),
    [
      ["/earn/dining", "remove", 1, 2],
      ["/earn/dining", "add", 3, 4],
    ],
  );
});

const dinedAt = (dates: [string, boolean][]) =>
  dates.map(([timestamp, has]) => obs(timestamp, { "/earn/other": rate("other", 1), ...(has ? { "/earn/dining": rate("dining", 3) } : {}) }));

test("an earn rate back unchanged within two years of its last reading was misread", () => {
  const readings = dinedAt([["20150101000000", true], ["20150401000000", true], ["20151001000000", false], ["20160101000000", false], ["20170301000000", true], ["20170601000000", true]]);
  assert.deepEqual(detectChanges(readings), []);
});

test("an earn rate back unchanged more than two years after its last reading was removed and re-added", () => {
  const readings = dinedAt([["20150101000000", true], ["20150401000000", true], ["20160101000000", false], ["20190101000000", false], ["20240101000000", true], ["20240401000000", true]]);
  assert.deepEqual(
    detectChanges(readings).map((c) => [c.path, c.op, c.before, c.after]),
    [
      ["/earn/dining", "remove", 1, 2],
      ["/earn/dining", "add", 3, 4],
    ],
  );
});

test("an earn rate read as a total with the program's points is unknown, not removed", () => {
  const hotels = { "/earn/hotels": rate("hotels", 10), "/earn/other": rate("other", 1) };
  const totalOnly = (timestamp: string) => obs(timestamp, { "/earn/other": rate("other", 1) }, true, ["/earn/hotels"]);
  assert.deepEqual(detectChanges([obs(T[0], hotels), obs(T[1], hotels), totalOnly(T[2]), totalOnly(T[3])]), []);
  const change = { path: "/earn/hotels", op: "remove" as const, from: rate("hotels", 10), before: 0, after: 1 };
  assert.equal(classify(totalOnly(T[2]), change), "unknown");
});

test("a gap is measured from the last reading that showed the rate, so sparse snapshots can't hide a long one", () => {
  const readings = dinedAt([["20150101000000", true], ["20150401000000", true], ["20170901000000", false], ["20180101000000", false], ["20180601000000", true], ["20180901000000", true]]);
  assert.deepEqual(
    detectChanges(readings).map((c) => [c.path, c.op]),
    [
      ["/earn/dining", "remove"],
      ["/earn/dining", "add"],
    ],
  );
});

const certOffer = (...labels: string[]) => ({ eligibility_text: null, via: null, tiers: [{ spend: { amount: 500000, currency: "USD" }, months: 3, rewards: labels.map((label) => ({ type: "certificate", label })) }] });

test("free nights worded differently but with the same count are not a change", () => {
  assert.equal(sameIgnoringWording(certOffer("4 free nights at any Category 1-4 Hyatt hotel"), certOffer("4 Free Nights at Category 1–4 Hyatt hotels")), true);
  assert.equal(sameIgnoringWording(certOffer("Free Night Reward"), certOffer("a Free Night Award")), true);
});

test("a different number of free nights is a change", () => {
  assert.equal(sameIgnoringWording(certOffer("4 free nights at any Category 1-4 Hyatt hotel"), certOffer("3 free nights at any Category 1-4 Hyatt hotel")), false);
  assert.equal(sameIgnoringWording(certOffer("two free nights"), certOffer("3 × Free Night Awards")), false);
});

test("a certificate that isn't a free night keeps its wording", () => {
  assert.equal(sameIgnoringWording(certOffer("$99 Companion Fare"), certOffer("$121 Companion Fare")), false);
});
