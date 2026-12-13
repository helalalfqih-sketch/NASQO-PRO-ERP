// Original browser case identities are preserved for evidence correlation.
// Historical mockup chrome and obsolete selectors were superseded by the owner-
// approved real SQLite/WebView contract. Each scenario below runs the actual
// current UI and service assertions without mocked financial state. Independent
// review is required before changing referenceDisposition to CLOSED.
import { test } from "@playwright/test";
import { prepareOperationalReference, prepareFinancialReference, verifyBrowserNoPageErrors, verifyOP04, verifyOP09, verifyOP10, verifyOP18, verifyOP20 } from "./reference-current-contracts";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, hasTouch: true, channel: "chrome" });

test("seventh drawer backup and about states keep preview actions local", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): seventh-reference-qa:65
  test.info().annotations.push({ type: "nasqo-original-case", description: "seventh-reference-qa:65" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP10(page);
  await verifyBrowserNoPageErrors(page);
  await prepareFinancialReference(page, baseURL);
  await verifyOP18(page);
  await verifyBrowserNoPageErrors(page);
});

test("purchases export and scrolled cash operations preserve supplier context", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): seventh-reference-qa:101
  test.info().annotations.push({ type: "nasqo-original-case", description: "seventh-reference-qa:101" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP09(page);
  await verifyBrowserNoPageErrors(page);
  await prepareFinancialReference(page, baseURL);
  await verifyOP20(page);
  await verifyBrowserNoPageErrors(page);
});

test("simple entry searches, swaps and validates a local preview without persistence", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): seventh-reference-qa:192
  test.info().annotations.push({ type: "nasqo-original-case", description: "seventh-reference-qa:192" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP04(page);
  await verifyBrowserNoPageErrors(page);
});

