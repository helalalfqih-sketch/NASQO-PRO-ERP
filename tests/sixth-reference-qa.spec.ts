// Original browser case identities are preserved for evidence correlation.
// Historical mockup chrome and obsolete selectors were superseded by the owner-
// approved real SQLite/WebView contract. Each scenario below runs the actual
// current UI and service assertions without mocked financial state. Independent
// review is required before changing referenceDisposition to CLOSED.
import { test } from "@playwright/test";
import { prepareOperationalReference, prepareFinancialReference, verifyBrowserNoPageErrors, verifyOP07, verifyOP10, verifyOP19 } from "./reference-current-contracts";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, hasTouch: true, channel: "chrome" });

test("scrolled drawer reference groups remain local and activation stays reachable", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): sixth-reference-qa:81
  test.info().annotations.push({ type: "nasqo-original-case", description: "sixth-reference-qa:81" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP10(page);
  await verifyBrowserNoPageErrors(page);
  await prepareFinancialReference(page, baseURL);
  await verifyOP19(page);
  await verifyBrowserNoPageErrors(page);
});

test("cash supplier keeps cash rows and zero balances separate from credit statements", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): sixth-reference-qa:134
  test.info().annotations.push({ type: "nasqo-original-case", description: "sixth-reference-qa:134" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP07(page);
  await verifyBrowserNoPageErrors(page);
});

