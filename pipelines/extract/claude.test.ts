import { test } from "node:test";
import assert from "node:assert/strict";
import { Budget, BudgetExceededError } from "./budget.js";
import { sampleExtraction } from "./fixtures.js";
import { extractedCardSchema } from "./schema.js";
import { ClaudeExtractor, EXTRACTION_MODEL, SYSTEM_PROMPT, type ExtractionContext, type ParseClient } from "./claude.js";
import { MemoryExtractionStore } from "./store.js";

const CTX: ExtractionContext = {
  cardName: "Chase Sapphire Reserve",
  pageUrl: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
  snapshotDate: "2020-01-12",
  categories: ["dining", "travel", "other"],
};

const PAGE = "Chase Sapphire Reserve. Visa Infinite. $550 Annual Fee. no foreign transaction fees. 3X points on dining. Earn 50,000 bonus points after you spend $4,000";

function stubClient(response: Record<string, unknown>) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: Record<string, unknown>) => {
          requests.push(params);
          return response;
        },
      },
    },
  } as unknown as ParseClient;
  return { client, requests };
}

const OK = {
  model: EXTRACTION_MODEL,
  stop_reason: "end_turn",
  usage: { input_tokens: 10_000, output_tokens: 1_000 },
  content: [{ type: "text", text: JSON.stringify(sampleExtraction()) }],
};

test("the request uses Opus 5.5, medium effort and server-side fallbacks", async () => {
  const { client, requests } = stubClient(OK);
  await new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX);
  const params = requests[0];
  assert.equal(params.model, EXTRACTION_MODEL);
  assert.equal(params.fallbacks, "default");
  assert.deepEqual(params.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal((params.output_config as { effort: string }).effort, "medium");
});

test("the page text and context reach the model", async () => {
  const { client, requests } = stubClient(OK);
  await new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX);
  const content = JSON.stringify(requests[0].messages);
  assert.match(content, /Archived on: 2020-01-12/);
  assert.match(content, /\$550 Annual Fee/);
});

test("extracted values are quote-verified and the call is charged", async () => {
  const response = { ...OK, content: [{ type: "text", text: JSON.stringify({ ...sampleExtraction(), fx_fee_bps: { value: 300, quote: "3% foreign fee" } }) }] };
  const { client } = stubClient(response);
  const budget = new Budget(5);
  const { extracted, dropped } = await new ClaudeExtractor(client, budget).extract(PAGE, CTX);
  assert.equal(extracted.fx_fee_bps.value, null);
  assert.deepEqual(dropped, ["fx_fee_bps"]);
  assert.ok(budget.spent > 0);
});

test("a refusal is an error, not an empty extraction", async () => {
  const { client } = stubClient({ ...OK, stop_reason: "refusal", content: [{ type: "text", text: "I can't help with that." }] });
  await assert.rejects(new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX), /refused/);
});

test("no parseable output is an error", async () => {
  const { client } = stubClient({ ...OK, content: [{ type: "text", text: "{\"is_card_page\": tr" }] });
  await assert.rejects(new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX), /no parseable output/);
});

test("an exhausted budget stops the call before it is made", async () => {
  const { client, requests } = stubClient(OK);
  const budget = new Budget(0);
  await assert.rejects(new ClaudeExtractor(client, budget).extract(PAGE, CTX), BudgetExceededError);
  assert.equal(requests.length, 0);
});

test("a cut-off response is charged before it fails", async () => {
  const { client } = stubClient({ ...OK, stop_reason: "max_tokens", content: [{ type: "text", text: "{\"is_card_page\": tr" }] });
  const budget = new Budget(5);
  await assert.rejects(new ClaudeExtractor(client, budget).extract(PAGE, CTX), /max_tokens/);
  assert.ok(budget.spent > 0);
});

test("output that doesn't match the schema is charged and reported", async () => {
  const { client } = stubClient({ ...OK, content: [{ type: "text", text: JSON.stringify({ is_card_page: true }) }] });
  const budget = new Budget(5);
  await assert.rejects(new ClaudeExtractor(client, budget).extract(PAGE, CTX), /no parseable output/);
  assert.ok(budget.spent > 0);
});

test("the same page text is extracted once and then served from the store", async () => {
  const { client, requests } = stubClient(OK);
  const budget = new Budget(5);
  const extractor = new ClaudeExtractor(client, budget, new MemoryExtractionStore());
  await extractor.extract(PAGE, CTX);
  const spent = budget.spent;
  const second = await extractor.extract(PAGE, { ...CTX, snapshotDate: "2021-01-01" });
  assert.equal(requests.length, 1);
  assert.equal(budget.spent, spent);
  assert.equal(second.fromCache, true);
});

test("a stored extraction is served even when the budget is spent", async () => {
  const store = new MemoryExtractionStore();
  const { client } = stubClient(OK);
  await new ClaudeExtractor(client, new Budget(5), store).extract(PAGE, CTX);
  const again = await new ClaudeExtractor(client, new Budget(0), store).extract(PAGE, CTX);
  assert.equal(again.fromCache, true);
});

test("a different card name is a separate extraction", async () => {
  const { client, requests } = stubClient(OK);
  const extractor = new ClaudeExtractor(client, new Budget(5), new MemoryExtractionStore());
  await extractor.extract(PAGE, CTX);
  await extractor.extract(PAGE, { ...CTX, cardName: "Chase Sapphire Preferred" });
  assert.equal(requests.length, 2);
});

test("isStored tells whether a page would be served without an API call", async () => {
  const { client, requests } = stubClient(OK);
  const extractor = new ClaudeExtractor(client, new Budget(5), new MemoryExtractionStore());
  assert.equal(extractor.isStored(PAGE, CTX), false);
  await extractor.extract(PAGE, CTX);
  assert.equal(extractor.isStored(PAGE, CTX), true);
  await extractor.extract(PAGE, CTX);
  assert.equal(extractor.storeHits, 1);
  assert.equal(requests.length, 1);
});

test("the prompt tells the model to flag bonuses stated as a ceiling", () => {
  assert.match(SYSTEM_PROMPT, /If the page states the bonus as a ceiling \('as high as', 'up to'\), set up_to true\./);
});

test("the prompt asks for the card's own rate, and flags a rate given only as a total with the program's points", () => {
  assert.match(SYSTEM_PROMPT, /An earn rate is what the card itself pays\./);
  assert.match(SYSTEM_PROMPT, /'up to 26 points total'/);
  assert.match(SYSTEM_PROMPT, /use the card's own portion if the page states it \('10x total miles: 4 miles from the card plus 6 from the program' is points 4, includes_program_points false\)\./);
  assert.match(SYSTEM_PROMPT, /If the page gives only the total, record the total and set includes_program_points true\./);
  assert.doesNotMatch(SYSTEM_PROMPT, /leave that rate out|the earn rate is the total/);
});

test("the schema lets an earn rate say it includes the program's points", () => {
  const earn = extractedCardSchema(["hotels"]).shape.earn.element;
  assert.equal(earn.parse({ ...sampleExtraction().earn[0], category: "hotels", includes_program_points: true }).includes_program_points, true);
});
