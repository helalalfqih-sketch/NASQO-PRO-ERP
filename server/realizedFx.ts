import type { DatabaseSync } from "node:sqlite";
import { parseNormalizedDate } from "../src/utils/dateUtils.ts";
import { parseExactDecimal, parseFinancialNumber, toMinorUnits } from "./moneyMath.ts";
import {
  insertJournalEntryRow,
  SqliteValidationError,
  upsertAccountRow,
} from "./sqliteDb.ts";

/**
 * Policy A realized foreign-exchange accounting engine (JOURNAL-001) — Web/SQLite server parity.
 * Mirrors flutter_app/lib/services/fx_settlement_commands.dart with exact BigInt minor-unit math.
 */

const FOREIGN_CURRENCIES: Readonly<Record<string, string>> = {
  "دولار": "دولار",
  usd: "دولار",
  USD: "دولار",
  "يورو": "يورو",
  eur: "يورو",
  EUR: "يورو",
};

const FUNCTIONAL_CURRENCY = "ريال";

const FX_ROLES = {
  fxGain: { name: "أرباح فروق العملة المحققة", category: "shop" as const },
  fxLoss: { name: "خسائر فروق العملة المحققة", category: "shop" as const },
  revenue: { name: "إيراد المبيعات", category: "sales" as const },
  purchases: { name: "المشتريات والمصروفات", category: "purchases" as const },
} as const;

export type FxObligationRecord = {
  id: string;
  accountId: string;
  counterpartAccountId: string;
  direction: "debit" | "credit";
  foreignCurrency: string;
  exchangeRate: number;
  entryDate: string;
  originalForeignMinor: number;
  originalCarryingMinor: number;
  remainingForeignMinor: number;
  remainingCarryingMinor: number;
  settledForeignMinor: number;
  returnedForeignMinor: number;
  journalId: string;
  settlementIds: string[];
  returnIds: string[];
};

export type FxSettlementRecord = {
  id: string;
  obligationId: string;
  accountId: string;
  cashAccountId: string;
  foreignCurrency: string;
  foreignMinor: number;
  settlementRate: number;
  historicalRate: number;
  settledFunctionalMinor: number;
  carryingRelievedMinor: number;
  fxGainMinor: number;
  fxLossMinor: number;
  fxAccountId: string | null;
  entryDate: string;
  journalId: string;
  legs: Array<{ accountId: string; debitMinor: number; creditMinor: number }>;
  reversedBy: string | null;
  reversedAt: string | null;
};

function ensureFxStateTable(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fx_settlement_state (
      workspace_id TEXT NOT NULL,
      state_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, state_key)
    );
  `);
}

function requireDateOpen(db: DatabaseSync, workspaceId: string, entryDate: string) {
  const clean = String(entryDate ?? "").trim();
  if (parseNormalizedDate(clean).iso !== clean) {
    throw new SqliteValidationError("تاريخ العملية غير صالح (YYYY-MM-DD).");
  }
  const ws = db
    .prepare("SELECT closed_until_date FROM workspaces WHERE id = ?")
    .get(workspaceId) as { closed_until_date: string | null } | undefined;
  if (!ws) throw new SqliteValidationError("مساحة العمل غير موجودة.");
  if (ws.closed_until_date && clean <= ws.closed_until_date) {
    throw new SqliteValidationError("الفترة المحاسبية مقفلة؛ لا يمكن الترحيل في هذا التاريخ.");
  }
  return clean;
}

function requireForeignCurrency(raw: unknown): string {
  if (typeof raw !== "string") throw new SqliteValidationError("عملة أجنبية غير صالحة.");
  const mapped = FOREIGN_CURRENCIES[raw.trim()];
  if (!mapped) throw new SqliteValidationError("يتطلب الترحيل بالعملة الأجنبية عملة أجنبية مدعومة (دولار أو يورو).");
  return mapped;
}

function requireStrictRate(raw: unknown): { value: number; exact: { value: bigint; scale: number } } {
  const num = parseFinancialNumber(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000_000) {
    throw new SqliteValidationError("سعر الصرف يجب أن يكون رقمًا موجبًا صالحًا.");
  }
  const exact = parseExactDecimal(num);
  if (!exact || exact.value <= 0n) {
    throw new SqliteValidationError("سعر الصرف غير صالح.");
  }
  return { value: num, exact };
}

function computeFunctionalMinor(foreignMinor: number, rateExact: { value: bigint; scale: number }): number {
  if (!Number.isSafeInteger(foreignMinor) || foreignMinor <= 0) {
    throw new SqliteValidationError("المبلغ يجب أن يكون أكبر من صفر.");
  }
  const scalePow = 10n ** BigInt(rateExact.scale);
  const numerator = BigInt(foreignMinor) * rateExact.value;
  // Deterministic half-up rounding to integer minor units
  const rounded = (numerator * 2n + scalePow) / (scalePow * 2n);
  if (rounded <= 0n || rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new SqliteValidationError("القيمة المعادلة بالعملة الأساسية خارج النطاق المسموح.");
  }
  return Number(rounded);
}

function proportionalCarrying(remainingCarrying: number, portionForeign: number, remainingForeign: number): number {
  if (portionForeign <= 0 || remainingForeign <= 0 || portionForeign > remainingForeign) {
    throw new SqliteValidationError("يتجاوز مبلغ التسوية أو المرتجع الرصيد القائم للمستند.");
  }
  if (portionForeign === remainingForeign) return remainingCarrying;
  const num = BigInt(remainingCarrying) * BigInt(portionForeign) * 2n + BigInt(remainingForeign);
  const den = BigInt(remainingForeign) * 2n;
  return Number(num / den);
}

export function ensureSystemFxAccounts(db: DatabaseSync, workspaceId: string) {
  const ensureRole = (role: keyof typeof FX_ROLES): string => {
    const existing = db
      .prepare("SELECT id FROM accounts WHERE workspace_id = ? AND currency = ? AND system_posting_role = ?")
      .get(workspaceId, FUNCTIONAL_CURRENCY, role) as { id: string } | undefined;
    if (existing) return existing.id;
    const spec = FX_ROLES[role];
    const nextCode = Number(
      (db.prepare("SELECT COALESCE(MAX(code_number), 0) + 1 AS n FROM accounts WHERE workspace_id = ?").get(workspaceId) as { n: number }).n,
    );
    const acc = upsertAccountRow(db, workspaceId, {
      name: `${spec.name} — ${FUNCTIONAL_CURRENCY}`,
      category: spec.category,
      currency: FUNCTIONAL_CURRENCY,
      openingBalance: 0,
      codeNumber: nextCode,
      isCashAccount: false,
      note: `nasqo:system:${role}`,
    });
    db.prepare("UPDATE accounts SET system_posting_role = ? WHERE workspace_id = ? AND id = ?").run(
      role,
      workspaceId,
      acc.id,
    );
    return acc.id;
  };
  return {
    fxGainId: ensureRole("fxGain"),
    fxLossId: ensureRole("fxLoss"),
    revenueId: ensureRole("revenue"),
    purchasesId: ensureRole("purchases"),
  };
}

function loadState<T>(db: DatabaseSync, workspaceId: string, key: string): T | null {
  const row = db
    .prepare("SELECT payload_json FROM fx_settlement_state WHERE workspace_id = ? AND state_key = ?")
    .get(workspaceId, key) as { payload_json: string } | undefined;
  return row ? (JSON.parse(row.payload_json) as T) : null;
}

function saveState(db: DatabaseSync, workspaceId: string, key: string, value: unknown) {
  db.prepare(
    `INSERT INTO fx_settlement_state (workspace_id, state_key, payload_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(workspace_id, state_key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
  ).run(workspaceId, key, JSON.stringify(value), new Date().toISOString());
}

export function postServerForeignObligation(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    id: string;
    idempotencyKey?: string;
    accountId: string;
    counterpartAccountId?: string;
    direction: "debit" | "credit";
    currency: string;
    amount: number | string;
    exchangeRate: number | string;
    entryDate: string;
    description?: string;
  },
): { obligation: FxObligationRecord; journalId: string } {
  ensureFxStateTable(db);
  const existing = loadState<FxObligationRecord>(db, workspaceId, `ob:${input.id}`);
  if (existing && input.idempotencyKey) {
    return { obligation: existing, journalId: existing.journalId };
  }
  const entryDate = requireDateOpen(db, workspaceId, input.entryDate);
  const foreignCurrency = requireForeignCurrency(input.currency);
  const foreignMinor = toMinorUnits(input.amount, 2);
  const rate = requireStrictRate(input.exchangeRate);
  const carryingMinor = computeFunctionalMinor(foreignMinor, rate.exact);

  db.exec("BEGIN IMMEDIATE");
  try {
    const roles = ensureSystemFxAccounts(db, workspaceId);
    const party = db
      .prepare("SELECT id, currency, is_cash_account FROM accounts WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, input.accountId) as { id: string; currency: string; is_cash_account: number } | undefined;
    if (!party || party.is_cash_account) {
      throw new SqliteValidationError("حساب الطرف غير موجود أو نقدي.");
    }
    if (party.currency !== FUNCTIONAL_CURRENCY && party.currency !== foreignCurrency) {
      throw new SqliteValidationError("عملة الحساب لا تطابق عملة المستند الأجنبي أو العملة الأساسية.");
    }
    const counterpartId =
      input.counterpartAccountId ?? (input.direction === "debit" ? roles.revenueId : roles.purchasesId);
    const isReceivable = input.direction === "debit";
    const functionalAmount = carryingMinor / 100;
    const journal = insertJournalEntryRow(db, workspaceId, {
      idempotencyKey: input.idempotencyKey ?? `fx-ob:${input.id}`,
      entryDate,
      description: input.description ?? `التزام عملة أجنبية ${input.id}`,
      currency: FUNCTIONAL_CURRENCY,
      exchangeRate: 1,
      lines: isReceivable
        ? [
            { accountId: input.accountId, debit: functionalAmount },
            { accountId: counterpartId, credit: functionalAmount },
          ]
        : [
            { accountId: counterpartId, debit: functionalAmount },
            { accountId: input.accountId, credit: functionalAmount },
          ],
    });

    const obligation: FxObligationRecord = {
      id: input.id,
      accountId: input.accountId,
      counterpartAccountId: counterpartId,
      direction: input.direction,
      foreignCurrency,
      exchangeRate: rate.value,
      entryDate,
      originalForeignMinor: foreignMinor,
      originalCarryingMinor: carryingMinor,
      remainingForeignMinor: foreignMinor,
      remainingCarryingMinor: carryingMinor,
      settledForeignMinor: 0,
      returnedForeignMinor: 0,
      journalId: journal.id,
      settlementIds: [],
      returnIds: [],
    };
    saveState(db, workspaceId, `ob:${input.id}`, obligation);
    db.exec("COMMIT");
    return { obligation, journalId: journal.id };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function settleServerForeignObligation(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    id: string;
    idempotencyKey?: string;
    obligationId: string;
    currency: string;
    amount: number | string;
    exchangeRate: number | string;
    cashAccountId: string;
    entryDate: string;
    description?: string;
  },
): { settlement: FxSettlementRecord; obligation: FxObligationRecord } {
  ensureFxStateTable(db);
  const existing = loadState<FxSettlementRecord>(db, workspaceId, `st:${input.id}`);
  if (existing && input.idempotencyKey) {
    const ob = loadState<FxObligationRecord>(db, workspaceId, `ob:${existing.obligationId}`)!;
    return { settlement: existing, obligation: ob };
  }
  const entryDate = requireDateOpen(db, workspaceId, input.entryDate);
  const foreignCurrency = requireForeignCurrency(input.currency);
  const settleForeignMinor = toMinorUnits(input.amount, 2);
  const rate = requireStrictRate(input.exchangeRate);
  const settledFunctionalMinor = computeFunctionalMinor(settleForeignMinor, rate.exact);

  db.exec("BEGIN IMMEDIATE");
  try {
    const roles = ensureSystemFxAccounts(db, workspaceId);
    const obligation = loadState<FxObligationRecord>(db, workspaceId, `ob:${input.obligationId}`);
    if (!obligation) throw new SqliteValidationError("المستند الأصلي غير موجود.");
    if (obligation.foreignCurrency !== foreignCurrency) {
      throw new SqliteValidationError("عملة التسوية لا تطابق عملة المستند الأصلي.");
    }
    const carryingRelieved = proportionalCarrying(
      obligation.remainingCarryingMinor,
      settleForeignMinor,
      obligation.remainingForeignMinor,
    );
    const isReceivable = obligation.direction === "debit";
    const diff = settledFunctionalMinor - carryingRelieved;

    let fxGainMinor = 0;
    let fxLossMinor = 0;
    let fxAccountId: string | null = null;
    const legs: Array<{ accountId: string; debitMinor: number; creditMinor: number }> = [];

    if (isReceivable) {
      legs.push({ accountId: input.cashAccountId, debitMinor: settledFunctionalMinor, creditMinor: 0 });
      legs.push({ accountId: obligation.accountId, debitMinor: 0, creditMinor: carryingRelieved });
      if (diff > 0) {
        fxGainMinor = diff;
        fxAccountId = roles.fxGainId;
        legs.push({ accountId: roles.fxGainId, debitMinor: 0, creditMinor: fxGainMinor });
      } else if (diff < 0) {
        fxLossMinor = -diff;
        fxAccountId = roles.fxLossId;
        legs.push({ accountId: roles.fxLossId, debitMinor: fxLossMinor, creditMinor: 0 });
      }
    } else {
      legs.push({ accountId: obligation.accountId, debitMinor: carryingRelieved, creditMinor: 0 });
      if (diff > 0) {
        fxLossMinor = diff;
        fxAccountId = roles.fxLossId;
        legs.push({ accountId: roles.fxLossId, debitMinor: fxLossMinor, creditMinor: 0 });
      }
      legs.push({ accountId: input.cashAccountId, debitMinor: 0, creditMinor: settledFunctionalMinor });
      if (diff < 0) {
        fxGainMinor = -diff;
        fxAccountId = roles.fxGainId;
        legs.push({ accountId: roles.fxGainId, debitMinor: 0, creditMinor: fxGainMinor });
      }
    }

    const journal = insertJournalEntryRow(db, workspaceId, {
      idempotencyKey: input.idempotencyKey ?? `fx-st:${input.id}`,
      entryDate,
      description: input.description ?? `تسوية فرق صرف ${input.id}`,
      currency: FUNCTIONAL_CURRENCY,
      exchangeRate: 1,
      lines: legs.map((l) => ({
        accountId: l.accountId,
        debit: l.debitMinor / 100,
        credit: l.creditMinor / 100,
      })),
    });

    obligation.remainingForeignMinor -= settleForeignMinor;
    obligation.remainingCarryingMinor -= carryingRelieved;
    obligation.settledForeignMinor += settleForeignMinor;
    obligation.settlementIds.push(input.id);
    saveState(db, workspaceId, `ob:${obligation.id}`, obligation);

    const settlement: FxSettlementRecord = {
      id: input.id,
      obligationId: obligation.id,
      accountId: obligation.accountId,
      cashAccountId: input.cashAccountId,
      foreignCurrency,
      foreignMinor: settleForeignMinor,
      settlementRate: rate.value,
      historicalRate: obligation.exchangeRate,
      settledFunctionalMinor,
      carryingRelievedMinor: carryingRelieved,
      fxGainMinor,
      fxLossMinor,
      fxAccountId,
      entryDate,
      journalId: journal.id,
      legs,
      reversedBy: null,
      reversedAt: null,
    };
    saveState(db, workspaceId, `st:${input.id}`, settlement);
    db.exec("COMMIT");
    return { settlement, obligation };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function returnServerForeignObligation(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    id: string;
    obligationId: string;
    amount?: number | string;
    exchangeRate?: number | string;
    entryDate: string;
  },
): { obligation: FxObligationRecord; carryingReversedMinor: number; historicalRate: number; journalId: string } {
  ensureFxStateTable(db);
  const entryDate = requireDateOpen(db, workspaceId, input.entryDate);
  db.exec("BEGIN IMMEDIATE");
  try {
    const obligation = loadState<FxObligationRecord>(db, workspaceId, `ob:${input.obligationId}`);
    if (!obligation) throw new SqliteValidationError("المستند الأصلي غير موجود.");
    if (input.exchangeRate !== undefined) {
      const r = requireStrictRate(input.exchangeRate);
      if (r.value !== obligation.exchangeRate) {
        throw new SqliteValidationError("يجب أن يستخدم المرتجع أو العكس سعر الصرف التاريخي الأصلي.");
      }
    }
    const returnForeign =
      input.amount === undefined ? obligation.remainingForeignMinor : toMinorUnits(input.amount, 2);
    const carryingReversed = proportionalCarrying(
      obligation.remainingCarryingMinor,
      returnForeign,
      obligation.remainingForeignMinor,
    );
    const isReceivable = obligation.direction === "debit";
    const amt = carryingReversed / 100;
    const journal = insertJournalEntryRow(db, workspaceId, {
      idempotencyKey: `fx-ret:${input.id}`,
      entryDate,
      description: `مردود عملة أجنبية بالسعر التاريخي ${input.id}`,
      currency: FUNCTIONAL_CURRENCY,
      exchangeRate: 1,
      lines: isReceivable
        ? [
            { accountId: obligation.counterpartAccountId, debit: amt },
            { accountId: obligation.accountId, credit: amt },
          ]
        : [
            { accountId: obligation.accountId, debit: amt },
            { accountId: obligation.counterpartAccountId, credit: amt },
          ],
    });
    obligation.remainingForeignMinor -= returnForeign;
    obligation.remainingCarryingMinor -= carryingReversed;
    obligation.returnedForeignMinor += returnForeign;
    obligation.returnIds.push(input.id);
    saveState(db, workspaceId, `ob:${obligation.id}`, obligation);
    db.exec("COMMIT");
    return {
      obligation,
      carryingReversedMinor: carryingReversed,
      historicalRate: obligation.exchangeRate,
      journalId: journal.id,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function reverseServerFxSettlement(
  db: DatabaseSync,
  workspaceId: string,
  input: { id: string; settlementId: string; entryDate: string },
): { settlement: FxSettlementRecord; obligation: FxObligationRecord; journalId: string } {
  ensureFxStateTable(db);
  const entryDate = requireDateOpen(db, workspaceId, input.entryDate);
  db.exec("BEGIN IMMEDIATE");
  try {
    const settlement = loadState<FxSettlementRecord>(db, workspaceId, `st:${input.settlementId}`);
    if (!settlement) throw new SqliteValidationError("سجل التسوية غير موجود.");
    if (settlement.reversedBy) throw new SqliteValidationError("تم عكس هذه التسوية مسبقًا.");
    const obligation = loadState<FxObligationRecord>(db, workspaceId, `ob:${settlement.obligationId}`);
    if (!obligation) throw new SqliteValidationError("المستند الأصلي غير موجود.");

    const journal = insertJournalEntryRow(db, workspaceId, {
      idempotencyKey: `fx-rev:${input.id}`,
      entryDate,
      description: `عكس تسوية فرق صرف ${input.settlementId}`,
      currency: FUNCTIONAL_CURRENCY,
      exchangeRate: 1,
      lines: settlement.legs.map((l) => ({
        accountId: l.accountId,
        debit: l.creditMinor / 100,
        credit: l.debitMinor / 100,
      })),
    });

    settlement.reversedBy = input.id;
    settlement.reversedAt = entryDate;
    saveState(db, workspaceId, `st:${settlement.id}`, settlement);

    obligation.remainingForeignMinor += settlement.foreignMinor;
    obligation.remainingCarryingMinor += settlement.carryingRelievedMinor;
    obligation.settledForeignMinor -= settlement.foreignMinor;
    saveState(db, workspaceId, `ob:${obligation.id}`, obligation);
    db.exec("COMMIT");
    return { settlement, obligation, journalId: journal.id };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
