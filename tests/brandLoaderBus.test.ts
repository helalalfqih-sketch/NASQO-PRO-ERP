import test from "node:test";
import assert from "node:assert/strict";
import {
  getActiveBrandLoaderLabel,
  runWithBrandLoader,
  subscribeBrandLoader,
} from "../src/utils/brandLoaderBus.ts";

test("runWithBrandLoader publishes label while running and clears on completion", async () => {
  const seen: (string | null)[] = [];
  const unsub = subscribeBrandLoader((label) => seen.push(label));
  assert.equal(getActiveBrandLoaderLabel(), null);

  const result = await runWithBrandLoader("جاري تصدير النسخة الاحتياطية...", async () => {
    assert.equal(getActiveBrandLoaderLabel(), "جاري تصدير النسخة الاحتياطية...");
    return 42;
  });

  assert.equal(result, 42);
  assert.equal(getActiveBrandLoaderLabel(), null);
  assert.deepEqual(seen, [null, "جاري تصدير النسخة الاحتياطية...", null]);
  unsub();
});

test("runWithBrandLoader preserves outermost specific label during nested operations", async () => {
  const result = await runWithBrandLoader("جاري استعادة backup.db...", async () => {
    assert.equal(getActiveBrandLoaderLabel(), "جاري استعادة backup.db...");
    return runWithBrandLoader("جاري حفظ بيانات الحساب...", async () => {
      assert.equal(getActiveBrandLoaderLabel(), "جاري استعادة backup.db...");
      return "ok";
    });
  });

  assert.equal(result, "ok");
  assert.equal(getActiveBrandLoaderLabel(), null);
});

test("runWithBrandLoader always clears state even when task throws", async () => {
  await assert.rejects(
    () =>
      runWithBrandLoader("جاري فتح واتساب...", async () => {
        assert.equal(getActiveBrandLoaderLabel(), "جاري فتح واتساب...");
        throw new Error("boom");
      }),
    /boom/,
  );

  assert.equal(getActiveBrandLoaderLabel(), null);
});

test("V22.0 runWithBrandLoader executes immediately with zero artificial pre/post delay", async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { setTimeout };
  try {
    const startedAt = Date.now();
    const value = await runWithBrandLoader(
      "جارٍ حفظ العملية...",
      async () => "instant",
      { preDelayMs: 320, minDurationMs: 420 },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.equal(value, "instant");
    assert.equal(getActiveBrandLoaderLabel(), null);
    assert.ok(elapsedMs < 100, `Expected immediate execution (<100ms), got ${elapsedMs}ms`);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
