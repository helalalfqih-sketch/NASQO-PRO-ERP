import { strict as assert } from "node:assert";
import { test } from "node:test";
import { NasqoHybridBridge, HybridBridgeError } from "../src/hybrid/bridge.ts";

/**
 * Independent residual I18N-001 validation for additional actual native error
 * strings from LocalWorkspaceSettings. Complements arabic-feedback.test.ts;
 * never writes to production or uses a private fixture.
 */
test("unmapped native settings errors remain Arabic and preserve code/retryability", async () => {
  const bridge = new NasqoHybridBridge();
  let nativeMessage = "";
  bridge.setTransportForTesting({
    postMessage(serialized) {
      const request = JSON.parse(serialized);
      bridge.handleInbound({
        protocolVersion: request.protocolVersion,
        kind: "response",
        requestId: request.requestId,
        action: request.action,
        ok: false,
        error: { code: "VALIDATION_ERROR", retryable: false, message: nativeMessage },
      });
    },
  });

  const additionalNativeMessages = [
    "Complete setup first",
    "Invalid preference",
    "Company name required",
    "Invalid provider",
    "Currency not in the workspace",
    "Preference persistence mismatch",
    "Invalid document defaults",
    "Missing default warehouse",
    "Invalid cashier settings",
    "Missing cashier item",
  ];

  for (const message of additionalNativeMessages) {
    nativeMessage = message;
    await assert.rejects(
      bridge.invoke("getSnapshot", { workspaceId: "local-erp-workspace" }),
      (error: unknown) => {
        assert.ok(error instanceof HybridBridgeError, message);
        assert.equal(error.code, "VALIDATION_ERROR", message);
        assert.equal(error.retryable, false, message);
        assert.match(error.message, /[ء-ي]/, message);
        assert.notEqual(error.message, message, message);
        assert.ok(!error.message.includes(message), message);
        return true;
      },
    );
  }
});

test("mixed Arabic plus technical native diagnostics must not disclose internals", async () => {
  const { arabicFeedback, isPositiveNotice } =
    await import("../src/utils/arabicFeedback.ts");

  const inputs = [
    "تعذر التنفيذ: DatabaseException SQLITE_CONSTRAINT PRIVATE_SENTINEL",
    "حدث خطأ في https://example.invalid/PRIVATE_SENTINEL",
    "تعذر التحديث: authorization=PRIVATE_SENTINEL",
    "المعاملات: user@example.invalid PRIVATE_SENTINEL",
  ];
  for (const input of inputs) {
    const output = arabicFeedback(input);
    assert.match(output, /[ء-ي]/);
    assert.doesNotMatch(output, /PRIVATE_SENTINEL|SQLITE_CONSTRAINT|example\.invalid|authorization=/i);
    assert.equal(isPositiveNotice(output), false);
  }

  const legitimate = "تعذر ترحيل القيد: الفترة المالية مغلقة حتى 2026-12-12";
  assert.equal(arabicFeedback(legitimate), legitimate);
  assert.equal(isPositiveNotice(legitimate), false);
});
