import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { arabicFeedback, isPositiveNotice } from "../../src/utils/arabicFeedback.ts";
const manifest = JSON.parse(readFileSync("qa/v71-ui-feedback/feedback-replacements.json", "utf8"));
const source = readFileSync(manifest.path, "utf8");
const privateDiagnostic = "TypeError: token=PRIVATE_SENTINEL";
const validArabic = "المبلغ 1250.50 ريال؛ تأكد من الحساب رقم 12";
class UncertainWriteError extends Error {}
function actualExpression(change) {
  if (source.includes(change.before)) return change.before;
  assert.ok(source.includes(change.after), "neither exact source expression is present");
  return change.after;
}
function checkError(message) {
  assert.equal(typeof message, "string");
  assert.match(message, /[ء-ي]/);
  assert.doesNotMatch(message, /PRIVATE_SENTINEL|token=|TypeError/);
  assert.equal(isPositiveNotice(message), false);
}
const expressionChanges = manifest.changes.filter(x => /^(?:err|error) instanceof Error/.test(x.before));
for (const [i, change] of expressionChanges.entries()) {
  test("operational display expression " + (i + 1) + " hides provider diagnostics and preserves Arabic financial text", () => {
    const expression = actualExpression(change);
    const evaluate = new Function("err", "error", "arabicFeedback", "UncertainWriteError", "return (" + expression + ")");
    const execute = error => evaluate(error, error, arabicFeedback, UncertainWriteError);
    checkError(execute(new Error(privateDiagnostic)));
    assert.ok(execute(new Error(validArabic)).includes(validArabic));
    checkError(execute(undefined));
  });
}
test("real native serviceError callback localizes an error without hiding it", () => {
  const match = source.match(/hybridBridge\.onHostEvent<\{ message\?: string \}>\("serviceError", \(payload\) => \{([\s\S]*?)\n      \}\),/);
  assert.ok(match, "actual serviceError handler missing");
  const actual = new Function("payload", "setSyncError", "arabicFeedback", match[1]);
  let messages = [];
  const emit = message => actual({ message }, value => messages.push(value), arabicFeedback);
  emit(privateDiagnostic);
  checkError(messages[0]);
  emit("Error: Workspace mismatch");
  assert.match(messages[1], /مساحة العمل/);
  emit(validArabic);
  assert.equal(messages[2], validArabic);
  emit("");
  assert.equal(messages.length, 3, "empty event must not invent an error");
});
test("uncertain restore has a safe visible message and preserves 7500ms feedback", () => {
  const match = source.match(/if \(err instanceof UncertainWriteError\) \{\s*showToast\(([\s\S]*?), 7500\);/);
  assert.ok(match, "actual uncertain restore branch missing");
  const evaluate = new Function("err", "arabicFeedback", "return (" + match[1] + ")");
  const actual = evaluate(new UncertainWriteError(privateDiagnostic), arabicFeedback);
  checkError(actual);
  assert.match(actual, /لم يُؤكّد|راجع حالة/);
});
test("uncertain invoice and receipt retain an explicit reconciliation warning", () => {
  const changes = expressionChanges.filter(x => x.after.includes("instanceof UncertainWriteError"));
  assert.equal(changes.length, 2);
  for (const change of changes) {
    const evaluate = new Function("err", "error", "arabicFeedback", "UncertainWriteError", "return (" + actualExpression(change) + ")");
    const error = new UncertainWriteError(privateDiagnostic);
    const message = evaluate(error, error, arabicFeedback, UncertainWriteError);
    checkError(message);
    assert.match(message, /لم يُؤكّد|راجع حالة/);
  }
});
function trashHarness(fail) {
  const match = source.match(/const moveToTrash = async \(\) => \{[\s\S]*?\n  \};/);
  assert.ok(match, "actual receipt trash handler missing");
  const events = { posts: [], errors: [], toast: [], saving: [], closed: 0, haptics: [] };
  const values = {
    editingEntry: { id: "qa-receipt", entryNumber: 42 },
    ctx: { uid: "qa-workspace", showToast: x => events.toast.push(x) },
    setLedgerDeleted: async (...args) => { events.posts.push(args); if (fail) throw new Error(privateDiagnostic); },
    setSaving: x => events.saving.push(x),
    finishSave: () => { events.closed++; },
    setTxError: x => events.errors.push(x),
    triggerHaptic: x => events.haptics.push(x),
    arabicFeedback,
  };
  const actual = new Function(...Object.keys(values), match[0] + "\nreturn moveToTrash;")(...Object.values(values));
  return { actual, events };
}
test("receipt deletion rejection is visible, never closes the dialog or reports success", async () => {
  const { actual, events } = trashHarness(true);
  await actual();
  assert.deepEqual(events.posts, [["qa-workspace", "qa-receipt", true]]);
  assert.deepEqual(events.saving, [true, false]);
  assert.equal(events.closed, 0);
  assert.deepEqual(events.toast, []);
  assert.equal(events.errors.length, 1);
  assert.equal(events.errors[0].field, "submit");
  checkError(events.errors[0].message);
});
test("receipt deletion success retains existing request, acknowledgement and lifecycle", async () => {
  const { actual, events } = trashHarness(false);
  await actual();
  assert.deepEqual(events.posts, [["qa-workspace", "qa-receipt", true]]);
  assert.deepEqual(events.saving, [true, false]);
  assert.equal(events.closed, 1);
  assert.equal(events.errors.length, 0);
  assert.equal(events.toast.length, 1);
  assert.match(events.toast[0], /تم نقل العملية #42/);
});
