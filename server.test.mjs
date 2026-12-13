import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { classify } from "./mock-ai.mjs";
import { createAppServer } from "./server.mjs";

const server = createAppServer({ classifyRequest: classify, timeoutMs: 50 });
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function postRaw(body) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

test("rejects empty or malformed input", async () => {
  for (const body of ["{", "{}", '{"text":"  "}', '{"text":42}']) {
    const response = await postRaw(body);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { status: "invalid_input" });
  }
});

test("returns a ready result for a valid request", async () => {
  const response = await postRaw(JSON.stringify({ text: "Вопрос о доставке" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ready",
    topic: "delivery",
    draft: "Спасибо за обращение. Уточним детали заявки.",
  });
});

test("returns manual review for model failures and invalid model output", async () => {
  for (const text of ["[error]", "[timeout]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    const response = await postRaw(JSON.stringify({ text }));
    assert.equal(response.status, 200, text);
    assert.deepEqual(await response.json(), {
      status: "manual_review",
      topic: null,
      draft: null,
    });
  }
});
