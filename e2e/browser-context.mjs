// History and navigation tests do not exercise local speech hardware/models.
// Install the stub before any page opens, including popups and fresh profiles.
export async function createE2eContext(browser, options) {
  const context = await browser.newContext(options);
  // Keep navigation visible to Playwright: worker-handled native tab opens can
  // load without emitting a page event, and Chromium's real SW registration
  // bypasses context.route() and can stall rapid navigations during precache.
  // Stub registration on top-level windows rather than using
  // serviceWorkers: "block", whose injected script throws in sandboxed file
  // previews. Offline/cache behavior is tested separately in public/sw.test.mjs.
  if (typeof context.addInitScript === "function") {
    await context.addInitScript(() => {
      if (window !== window.top) return;
      try {
        if ("serviceWorker" in navigator && navigator.serviceWorker) {
          navigator.serviceWorker.register = () => new Promise(() => {});
        }
      } catch {
        // Ignore origins without serviceWorker access.
      }
    });
  }
  await context.route(/\/sw\.js(?:\?.*)?$/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: "// No fetch interception in history/navigation tests.\n",
  }));
  await context.route("**/api/speech/warm", (route) => route.fulfill({ status: 204 }));
  return context;
}
