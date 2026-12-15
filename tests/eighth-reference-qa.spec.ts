// Original browser case identities are preserved for evidence correlation.
// Historical mockup chrome and obsolete selectors were superseded by the owner-
// approved real SQLite/WebView contract. Each scenario below runs the actual
// current UI and service assertions without mocked financial state. Independent
// review is required before changing referenceDisposition to CLOSED.
import { test } from "@playwright/test";
import { prepareOperationalReference, prepareFinancialReference, verifyBrowserNoPageErrors, verifyOP02, verifyOP03, verifyOP20 } from "./reference-current-contracts";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, hasTouch: true, channel: "chrome" });

test("cash currency choices retain local selection and disclose empty currencies", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): eighth-reference-qa:76
  test.info().annotations.push({ type: "nasqo-original-case", description: "eighth-reference-qa:76" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP02(page);
  await verifyBrowserNoPageErrors(page);
});

test("cash search exposes nine modes and filters only available local metadata", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): eighth-reference-qa:122
  test.info().annotations.push({ type: "nasqo-original-case", description: "eighth-reference-qa:122" });
  test.setTimeout(60_000);
  await prepareFinancialReference(page, baseURL);
  await verifyOP20(page);
  await verifyBrowserNoPageErrors(page);
});

test("cash invoice preview preserves item totals and contained document zoom", async ({ page, baseURL }) => {
  // Stable original evidence ID (original location): eighth-reference-qa:189
  test.info().annotations.push({ type: "nasqo-original-case", description: "eighth-reference-qa:189" });
  test.setTimeout(60_000);
  await prepareOperationalReference(page, baseURL);
  await verifyOP03(page);
  await verifyBrowserNoPageErrors(page);
});

