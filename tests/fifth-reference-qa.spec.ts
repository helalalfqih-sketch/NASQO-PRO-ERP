// Original browser case identities are preserved for evidence correlation.
// Historical mockup chrome and obsolete selectors were superseded by the owner-
// approved real SQLite/WebView contract. Each scenario below runs the actual
// current UI and service assertions without mocked financial state. Independent
// review is required before changing referenceDisposition to CLOSED.
import { test } from "@playwright/test";
import { prepareOperationalReference, prepareFinancialReference, verifyBrowserNoPageErrors, verifyOP01, verifyOP10, verifyOP19 } from "./reference-current-contracts";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, hasTouch: true, channel: "chrome" });

test("reference dashboard keeps its complete action grid and account cards usable", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): fifth-reference-qa:31
  test.info().annotations.push({ type: "nasqo-original-case", description: "fifth-reference-qa:31" });
  test.setTimeout(40_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP01(page);
  await verifyBrowserNoPageErrors(page);
});

test("reference drawer closes, scrolls and opens WhatsApp and warehouses locally", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): fifth-reference-qa:85
  test.info().annotations.push({ type: "nasqo-original-case", description: "fifth-reference-qa:85" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP10(page);
  await verifyBrowserNoPageErrors(page);
  await prepareFinancialReference(page, baseURL);
  await verifyOP19(page);
  await verifyBrowserNoPageErrors(page);
});

