export const validId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9:_-]{1,180}$/.test(v);

const accountKeys = ["id","name","category","phone","currency","note","openingDirection",
  "creditLimit","openingBalance","isCashAccount","codeNumber"] as const;
const editable = new Set<string>(["name","phone","note","creditLimit"]);
function validAccount(p: any): boolean {
  return !!p && typeof p === "object" && !Array.isArray(p) &&
    Object.keys(p).length === accountKeys.length && accountKeys.every(k => Object.hasOwn(p,k)) &&
    validId(p.id) && typeof p.name === "string" && p.name.trim().length > 0 && p.name.length <= 100 &&
    ["purchases","sales","clients","employees","transfers","shop"].includes(p.category) &&
    ["sar","usd","eur","currency2"].includes(p.currency) &&
    ["credit","debit"].includes(p.openingDirection) &&
    typeof p.phone === "string" && p.phone.length <= 32 &&
    typeof p.note === "string" && p.note.length <= 300 &&
    Number.isFinite(p.creditLimit) && p.creditLimit >= 0 && p.creditLimit <= 1000000000000 &&
    Number.isFinite(p.openingBalance) && [0,1].includes(p.isCashAccount) &&
    Number.isSafeInteger(p.codeNumber) && p.codeNumber > 0;
}
export function validAccountCommand(t: unknown,p: any): boolean {
  if (t === "account.create") return validAccount(p) && p.openingBalance === 0;
  return t === "account.update" && p && Object.keys(p).length === 3 &&
    validAccount(p.before) && validAccount(p.after) && p.id === p.before.id &&
    p.after.id === p.id && accountKeys.every(k => editable.has(k) || p.before[k] === p.after[k]);
}

// Revision zero is the starting cursor. A skipped or unsupported operation
// would silently diverge the account catalog, so fail the whole page.
export const validCursor = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9][0-9]{0,17})$/.test(value);

export function validAccountPage(workspace: string, cursor: string, rows: Record<string, unknown>[]): boolean {
  if (!validId(workspace) || !validCursor(cursor) || rows.length > 100) return false;
  let revision = BigInt(cursor);
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.workspace_id !== workspace || !validId(row.operation_id) || ids.has(row.operation_id) ||
        !validAccountCommand(row.operation_type, row.payload) || !validCursor(row.server_revision)) return false;
    revision += 1n;
    if (BigInt(row.server_revision) !== revision) return false;
    ids.add(row.operation_id);
  }
  return true;
}
