// Original browser case identities are preserved for evidence correlation.
// Historical mockup chrome and obsolete selectors were superseded by the owner-
// approved real SQLite/WebView contract. Each scenario below runs the actual
// current UI and service assertions without mocked financial state. Independent
// review is required before changing referenceDisposition to CLOSED.
import { test } from "@playwright/test";
import { prepareOperationalReference, prepareFinancialReference, verifyBrowserNoPageErrors, verifyOP01, verifyOP05, verifyOP06, verifyOP17 } from "./reference-current-contracts";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, hasTouch: true, channel: "chrome" });

test("account opening balance and invoice reference states", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): third-reference-qa:29
  test.info().annotations.push({ type: "nasqo-original-case", description: "third-reference-qa:29" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP05(page);
  await verifyBrowserNoPageErrors(page);
  await prepareOperationalReference(page, baseURL);
  await verifyOP06(page);
  await verifyBrowserNoPageErrors(page);
});

test("warehouse creation and inventory report export reference states", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): third-reference-qa:82
  test.info().annotations.push({ type: "nasqo-original-case", description: "third-reference-qa:82" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP01(page);
  await verifyBrowserNoPageErrors(page);
  await prepareFinancialReference(page, baseURL);
  await verifyOP17(page);
  await verifyBrowserNoPageErrors(page);
});

