import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classify } from "./codex-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function handleTriage(request, response, classifyRequest, timeoutMs) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 20_000) return json(response, 400, { status: "invalid_input" });
    chunks.push(chunk);
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    typeof payload.text !== "string" ||
    payload.text.trim().length === 0
  ) {
    return json(response, 400, { status: "invalid_input" });
  }
  if (payload.text.length > 8000) {
    return json(response, 400, { status: "invalid_input" });
  }

  const controller = new AbortController();
  let timeout;
  try {
    const resultText = await Promise.race([
      classifyRequest(payload.text, { signal: controller.signal }),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error("AI request timed out"));
        }, timeoutMs);
      }),
    ]);
    const result = JSON.parse(resultText);
    const validTopics = ["delivery", "pricing", "other"];
    if (
      result === null ||
      typeof result !== "object" ||
      !validTopics.includes(result.topic) ||
      typeof result.draft !== "string" ||
      result.draft.trim().length === 0
    ) {
      return json(response, 200, { status: "manual_review", topic: null, draft: null });
    }
    return json(response, 200, { status: "ready", topic: result.topic, draft: result.draft });
  } catch {
    return json(response, 200, { status: "manual_review", topic: null, draft: null });
  } finally {
    clearTimeout(timeout);
  }
}

export function createAppServer({ classifyRequest = classify, timeoutMs = 25_000 } = {}) {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response, classifyRequest, timeoutMs);
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  createAppServer().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
