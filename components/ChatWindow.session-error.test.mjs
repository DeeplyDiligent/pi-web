import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const chatWindow = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const chatInput = await readFile(new URL("./ChatInput.tsx", import.meta.url), "utf8");
const useAgentSession = await readFile(new URL("../hooks/useAgentSession.ts", import.meta.url), "utf8");

test("ChatWindow keeps the chat transcript visible on session error and passes it to the bottom composer", () => {
  assert.doesNotMatch(chatWindow, /if \(error\) \{\s*return \(/);
  assert.match(chatWindow, /sessionError=\{error\}/);
  assert.match(chatWindow, /onRetrySessionError=\{retryLoadSession\}/);
  assert.match(chatWindow, /onDismissSessionError=\{dismissError\}/);
});

test("ChatInput renders sessionError as an alert notification above the composer", () => {
  assert.match(
    chatInput,
    /\{sessionError && \(\s*<div\s+role="alert"[\s\S]*?\{sessionError\}[\s\S]*?onRetrySessionError[\s\S]*?onDismissSessionError/,
  );
});

test("useAgentSession exposes dismissError/retryLoadSession and retries on online", () => {
  assert.match(useAgentSession, /const dismissError = useCallback\(\(\) => setError\(null\), \[\]\);/);
  assert.match(useAgentSession, /const retryLoadSession = useCallback\(\(\) => \{/);
  assert.match(useAgentSession, /if \(!error\) return;[\s\S]*?window\.addEventListener\("online", onOnline\);/);
});
