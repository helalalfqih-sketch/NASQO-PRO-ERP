// Original browser case identities are preserved for evidence correlation.
// Historical mockup chrome and obsolete selectors were superseded by the owner-
// approved real SQLite/WebView contract. Each scenario below runs the actual
// current UI and service assertions without mocked financial state. Independent
// review is required before changing referenceDisposition to CLOSED.
import { test } from "@playwright/test";
import { prepareOperationalReference, prepareFinancialReference, verifyBrowserNoPageErrors, verifyOP05, verifyOP08, verifyOP09 } from "./reference-current-contracts";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, hasTouch: true, channel: "chrome" });

test("dashboard additions and searchable account picker reference states", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): fourth-reference-qa:33
  test.info().annotations.push({ type: "nasqo-original-case", description: "fourth-reference-qa:33" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP05(page);
  await verifyBrowserNoPageErrors(page);
});

test("purchases exports and scrolled supplier operation reference states", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): fourth-reference-qa:82
  test.info().annotations.push({ type: "nasqo-original-case", description: "fourth-reference-qa:82" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP08(page);
  await verifyBrowserNoPageErrors(page);
  await prepareOperationalReference(page, baseURL);
  await verifyOP09(page);
  await verifyBrowserNoPageErrors(page);
});

