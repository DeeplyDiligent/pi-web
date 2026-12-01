import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { parseCopilotCatalog, copilotCatalogUrl, COPILOT_HEADERS } = await jiti.import("./copilot-catalog.ts");

export function upstream(id = "new-model", overrides = {}) {
  return {
    id, name: id, model_picker_enabled: true, policy: { state: "enabled" },
    supported_endpoints: ["/responses"],
    capabilities: { type: "chat", limits: { max_context_window_tokens: 1000000, max_output_tokens: 128000 },
      supports: { tool_calls: true, streaming: true, vision: true, reasoning_effort: ["low", "medium", "high", "xhigh", "max"] } },
    ...overrides,
  };
}
const baseUrl = "https://api.individual.githubcopilot.com";

test("discovers unseen models using actual API and capability metadata, including IDE headers", () => {
  const { models, unknownPricing } = parseCopilotCatalog({ data: [upstream("gpt-6-astra")] }, [], baseUrl);
  assert.equal(models[0].api, "openai-responses");
  assert.equal(models[0].contextWindow, 1000000);
  assert.equal(models[0].maxTokens, 128000);
  assert.deepEqual(models[0].input, ["text", "image"]);
  assert.equal(models[0].thinkingLevelMap.off, null);
  assert.equal(models[0].thinkingLevelMap.max, "max");
  assert.deepEqual(models[0].headers, COPILOT_HEADERS);
  assert.deepEqual(unknownPricing, ["gpt-6-astra"]);
});

test("prefers Responses for new dual-API models regardless of catalog endpoint order", () => {
  // MAI Code 2 advertises both, but chat/completions returns HTTP 400:
  // "no model endpoints available given user constraints".
  for (const supported_endpoints of [
    ["/chat/completions", "/responses"],
    ["/responses", "/chat/completions"],
  ]) {
    const { models } = parseCopilotCatalog({ data: [upstream("mai-code-2", { supported_endpoints })] }, [], baseUrl);
    assert.equal(models[0].api, "openai-responses");
    assert.equal(models[0].compat.supportsReasoningEffort, undefined);
  }
});

test("preserves a known API when Responses is also advertised", () => {
  const known = { id: "known", api: "openai-completions", compat: { supportsStore: false } };
  const { models } = parseCopilotCatalog({ data: [upstream("known", {
    supported_endpoints: ["/responses", "/chat/completions"],
  })] }, [known], baseUrl);
  assert.equal(models[0].api, "openai-completions");
  assert.equal(models[0].compat.supportsStore, false);
});

test("falls back to a supported API when the known API is no longer advertised", () => {
  const known = { id: "known", api: "anthropic-messages", compat: { forceAdaptiveThinking: true } };
  const { models } = parseCopilotCatalog({ data: [upstream("known", {
    supported_endpoints: ["/chat/completions", "/responses"],
  })] }, [known], baseUrl);
  assert.equal(models[0].api, "openai-responses");
  assert.equal(models[0].compat.forceAdaptiveThinking, undefined);
});

test("keeps chat-completions-only models usable", () => {
  const { models } = parseCopilotCatalog({ data: [upstream("chat-only", {
    supported_endpoints: ["/chat/completions"],
  })] }, [], baseUrl);
  assert.equal(models[0].api, "openai-completions");
  assert.equal(models[0].compat.supportsReasoningEffort, true);
});

test("imports Copilot's flat per-million pricing and active promotion", () => {
  const billing = {
    token_prices: { batch_size: 1000000, default: {
      input_price: 100, cache_price: 5, cache_write_price: 0, output_price: 500,
    } },
    promo: { discount_percent: 50, ends_at: "2099-01-01T00:00:00Z" },
  };
  const { models, unknownPricing } = parseCopilotCatalog({
    data: [upstream("mai-code-2", { billing })],
  }, [], baseUrl);
  assert.deepEqual(models[0].cost, { input: 0.5, cacheRead: 0.025, cacheWrite: 0, output: 2.5 });
  assert.deepEqual(unknownPricing, []);
});

test("uses list pricing after a Copilot promotion expires", () => {
  const billing = {
    token_prices: { batch_size: 1000000, default: {
      input_price: 100, cache_price: 5, cache_write_price: 0, output_price: 500,
    } },
    promo: { discount_percent: 50, ends_at: "2000-01-01T00:00:00Z" },
  };
  const { models } = parseCopilotCatalog({ data: [upstream("mai-code-2", { billing })] }, [], baseUrl);
  assert.deepEqual(models[0].cost, { input: 1, cacheRead: 0.05, cacheWrite: 0, output: 5 });
});

test("does not assign a flat cost to Copilot's tiered context pricing", () => {
  const billing = { token_prices: {
    batch_size: 1000000,
    default: { input_price: 100, cache_price: 5, cache_write_price: 0, output_price: 500 },
    long_context: { input_price: 200, cache_price: 10, cache_write_price: 0, output_price: 750 },
  } };
  const { models, unknownPricing } = parseCopilotCatalog({
    data: [upstream("tiered", { billing })],
  }, [], baseUrl);
  assert.deepEqual(models[0].cost, { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  assert.deepEqual(unknownPricing, ["tiered"]);
});

test("preserves known compatibility and vetted pricing while updating limits", () => {
  const cost = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
  const known = { id: "known", api: "anthropic-messages", cost, compat: { forceAdaptiveThinking: true } };
  const { models, unknownPricing } = parseCopilotCatalog({ data: [upstream("known", { supported_endpoints: ["/chat/completions", "/v1/messages"] })] }, [known], baseUrl);
  assert.equal(models[0].api, "anthropic-messages");
  assert.equal(models[0].compat.forceAdaptiveThinking, true);
  assert.deepEqual(models[0].cost, cost);
  assert.deepEqual(unknownPricing, []);
});

test("filters disabled, hidden, non-chat, and unsupported models", () => {
  const data = [upstream("ok"), upstream("disabled", { policy: { state: "disabled" } }),
    upstream("hidden", { model_picker_enabled: false }), upstream("embedding", { capabilities: { type: "embeddings" } }),
    upstream("unknown-api", { supported_endpoints: ["/something-new"] })];
  const parsed = parseCopilotCatalog({ data }, [], baseUrl);
  assert.deepEqual(parsed.models.map(m => m.id), ["ok"]);
  assert.equal(parsed.skipped, 1);
});

test("Individual policy fallback does not broaden business accounts", () => {
  const data = [upstream("policy-only", { model_picker_enabled: false })];
  assert.equal(parseCopilotCatalog({ data }, [], baseUrl).models.length, 1);
  assert.equal(parseCopilotCatalog({ data }, [], "https://api.business.githubcopilot.com").models.length, 0);
});

test("rejects invalid catalogs and untrusted destinations", () => {
  assert.throws(() => parseCopilotCatalog({ error: "oops" }, [], baseUrl));
  for (const url of ["http://api.individual.githubcopilot.com", "https://api.individual.githubcopilot.com.evil.com", "https://example.com", "https://user@api.business.githubcopilot.com", baseUrl + "/proxy"]) {
    assert.throws(() => copilotCatalogUrl(url));
  }
  assert.equal(copilotCatalogUrl(baseUrl), baseUrl + "/models");
});

test("budgets image resize limits for Copilot Gemini models without altering other models", () => {
  const defaultLimits = { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } };
  const knownGemini = { id: "gemini-4-neon", api: "openai-completions", inputLimits: defaultLimits };
  const knownClaude = { id: "claude-sonnet-5", api: "anthropic-messages", inputLimits: defaultLimits };
  const geminiEntry = upstream("gemini-4-neon", {
    vendor: "Google",
    supported_endpoints: ["/chat/completions"],
    capabilities: {
      type: "chat",
      limits: {
        max_context_window_tokens: 1048576,
        max_output_tokens: 65536,
        vision: { max_prompt_image_size: 3145728, max_prompt_images: 10 },
      },
      supports: { tool_calls: true, streaming: true, vision: true, reasoning_effort: ["low", "medium", "high"] },
    },
  });
  const claudeEntry = upstream("claude-sonnet-5", {
    vendor: "Anthropic",
    supported_endpoints: ["/v1/messages"],
    capabilities: {
      type: "chat",
      limits: {
        max_context_window_tokens: 200000,
        max_output_tokens: 64000,
        vision: { max_prompt_image_size: 3145728, max_prompt_images: 5 },
      },
      supports: { tool_calls: true, streaming: true, vision: true },
    },
  });
  const gptEntry = upstream("gpt-6-sol", {
    vendor: "OpenAI",
    capabilities: {
      type: "chat",
      limits: {
        max_context_window_tokens: 1050000,
        max_output_tokens: 128000,
        vision: { max_prompt_image_size: 3145728, max_prompt_images: 1 },
      },
      supports: { tool_calls: true, streaming: true, vision: true },
    },
  });
  const geminiManyImages = upstream("gemini-4-many", {
    vendor: "Google",
    supported_endpoints: ["/chat/completions"],
    capabilities: {
      type: "chat",
      limits: {
        max_context_window_tokens: 1000000,
        max_output_tokens: 64000,
        vision: { max_prompt_image_size: 3145728, max_prompt_images: 100 },
      },
      supports: { tool_calls: true, streaming: true, vision: true },
    },
  });
  const { models } = parseCopilotCatalog(
    { data: [geminiEntry, claudeEntry, gptEntry, geminiManyImages] },
    [knownGemini, knownClaude],
    baseUrl,
  );
  assert.deepEqual(models[0].inputLimits, {
    images: {
      maxPerRequest: 10,
      resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 419430, jpegQuality: 80 },
    },
  });
  assert.deepEqual(models[1].inputLimits, defaultLimits);
  assert.equal(models[2].inputLimits, undefined);
  assert.deepEqual(models[3].inputLimits, {
    images: {
      maxPerRequest: 100,
      resize: { maxBytes: 262144 },
    },
  });
});
