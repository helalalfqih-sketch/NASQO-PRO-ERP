import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAccountStatementWhatsAppCaption,
  buildDocumentWhatsAppCaption,
  computeWebAuthoritativeBalances,
  formatBalanceDirection,
  resolveWhatsAppActionPolicy,
} from "../src/utils/whatsappDocumentShare.ts";
import type { AccountRecord, LedgerEntryRecord } from "../src/types.ts";

test("V23.4 formatBalanceDirection maps credit to لكم, debit to عليكم, and zero to متزن", () => {
  assert.deepEqual(formatBalanceDirection(50000), { label: "لكم", tone: "credit" });
  assert.deepEqual(formatBalanceDirection(-150000), { label: "عليكم", tone: "debit" });
  assert.deepEqual(formatBalanceDirection(0), { label: "متزن", tone: "neutral" });
});

test("V23.4 historical document caption explicitly separates historical post-transaction balance from current balance", () => {
  const caption = buildDocumentWhatsAppCaption({
    companyName: "شركة النور للتجارة",
    accountName: "مؤسسة الأفق",
    documentType: "فاتورة بيع",
    entryNumber: 1001,
    documentNumber: "INV-1001",
    entryDate: "2026-12-01",
    amountMinor: 100000,
    currency: "ريال",
    previousBalanceMinor: -50000,
    postTransactionBalanceMinor: -150000,
    currentBalanceMinor: 80000,
    isHistorical: true,
  });

  assert.match(caption, /\*شركة النور للتجارة\*/);
  assert.match(caption, /فاتورة بيع رقم #1001 \(مرجع: INV-1001\)/);
  assert.match(caption, /التاريخ: 2026-12-01/);
  assert.match(caption, /العميل \/ المورد: مؤسسة الأفق/);
  assert.match(caption, /مبلغ العملية: 1,000 ريال/);
  assert.match(caption, /الرصيد السابق: 500 ريال \(عليكم\)/);
  assert.match(caption, /الرصيد بعد هذه العملية \(تاريخي\): 1,500 ريال \(عليكم\)/);
  assert.match(caption, /الرصيد الحالي للحساب: 800 ريال \(لكم\)/);
});

test("V23.4 latest document caption labels post-transaction balance as current without duplicate historical line", () => {
  const caption = buildDocumentWhatsAppCaption({
    companyName: "شركة النور للتجارة",
    accountName: "مؤسسة الأفق",
    documentType: "سند قبض",
    entryNumber: 1002,
    entryDate: "2026-12-02",
    amountMinor: 200000,
    currency: "ريال",
    previousBalanceMinor: -150000,
    postTransactionBalanceMinor: 50000,
    currentBalanceMinor: 50000,
    isHistorical: false,
  });

  assert.match(caption, /سند قبض رقم #1002/);
  assert.match(caption, /الرصيد السابق: 1,500 ريال \(عليكم\)/);
  assert.match(caption, /الرصيد بعد العملية \(الحالي\): 500 ريال \(لكم\)/);
  assert.doesNotMatch(caption, /تاريخي/);
});

test("V23.4 account statement caption includes debit, credit, and current balance direction", () => {
  const caption = buildAccountStatementWhatsAppCaption({
    companyName: "شركة النور للتجارة",
    accountName: "مورد الخليج",
    statementDate: "2026-12-17",
    currency: "ريال",
    openingBalanceMinor: -50000,
    totalDebitMinor: 150000,
    totalCreditMinor: 230000,
    currentBalanceMinor: 80000,
  });

  assert.match(caption, /كشف حساب: مورد الخليج/);
  assert.match(caption, /إجمالي المدين \(عليكم\): 1,500 ريال/);
  assert.match(caption, /إجمالي الدائن \(لكم\): 2,300 ريال/);
  assert.match(caption, /الرصيد الحالي للحساب: 800 ريال \(لكم\)/);

  const withGreeting = buildAccountStatementWhatsAppCaption({
    companyName: "شركة النور للتجارة",
    accountName: "مورد الخليج",
    statementDate: "2026-12-17",
    currency: "ريال",
    openingBalanceMinor: -50000,
    totalDebitMinor: 150000,
    totalCreditMinor: 230000,
    currentBalanceMinor: 80000,
    balanceGreeting: "تحية طيبة\nالسلام عليكم مورد الخليج، تحية طيبة من شركة النور للتجارة.",
  });
  assert.match(withGreeting, /الرصيد الحالي للحساب: 800 ريال \(لكم\)/);
  assert.match(withGreeting, /تحية طيبة/);
});

test("V23.4 computeWebAuthoritativeBalances matches SQLite exact minor-unit oracle across invoices, vouchers and returns", () => {
  const account: Pick<AccountRecord, "id" | "currency" | "openingBalance" | "openingDirection" | "isCashAccount"> = {
    id: "acc_1",
    currency: "ريال",
    openingBalance: 500,
    openingDirection: "debit",
    isCashAccount: false,
  };
  const makeEntry = (partial: Partial<LedgerEntryRecord> & { id: string; entryNumber: number; entryDate: string; amount: number; direction: "debit" | "credit" }): LedgerEntryRecord => ({
    ownerId: "w",
    accountId: "acc_1",
    accountName: "مؤسسة الأفق",
    counterpartAccountId: "",
    counterpartAccountName: "",
    kind: "invoice",
    typeLabel: "فاتورة بيع",
    payment: "credit",
    currency: "ريال",
    exchangeRate: 1,
    details: "",
    documentNumber: "",
    warehouseId: "",
    warehouseName: "",
    invoiceContent: "free",
    deleted: false,
    createdAtMs: 0,
    ...partial,
  });

  const e1 = makeEntry({ id: "inv_1", entryNumber: 1001, entryDate: "2026-12-01", amount: 1000, direction: "debit", typeLabel: "فاتورة بيع" });
  const e2 = makeEntry({ id: "vch_2", entryNumber: 1002, entryDate: "2026-12-02", amount: 2000, direction: "credit", kind: "voucher", typeLabel: "سند قبض" });
  const e3 = makeEntry({ id: "ret_3", entryNumber: 1003, entryDate: "2026-12-03", amount: 300, direction: "credit", kind: "return", typeLabel: "مرتجع مبيعات" });
  const ledger = [e1, e2, e3];

  const hist = computeWebAuthoritativeBalances(account, ledger, e1);
  assert.equal(hist.previousBalanceMinor, -50000);
  assert.equal(hist.postTransactionBalanceMinor, -150000);
  assert.equal(hist.currentBalanceMinor, 80000);
  assert.equal(hist.isHistorical, true);

  const latest = computeWebAuthoritativeBalances(account, ledger, e3);
  assert.equal(latest.previousBalanceMinor, 50000);
  assert.equal(latest.postTransactionBalanceMinor, 80000);
  assert.equal(latest.currentBalanceMinor, 80000);
  assert.equal(latest.isHistorical, false);
});

test("V23.4 resolveWhatsAppActionPolicy enforces read-only sharing for unchanged/posted/imported docs and never silently shares unsaved edits", () => {
  // 1. New document -> save once before sharing
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: false,
      dirty: false,
      metadataOnly: false,
      isImmutablePostedOrImported: false,
      hybridLocal: true,
    }),
    { mode: "save-and-share", label: "حفظ وفتح واتساب" },
  );

  // 2. Existing unchanged posted/imported document -> "إرسال واتساب" with ZERO save/repost
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: false,
      metadataOnly: true,
      isImmutablePostedOrImported: true,
      hybridLocal: true,
    }),
    { mode: "share-persisted-only", label: "إرسال واتساب" },
  );

  // 3. Existing modified posted document with metadata-only edits -> save authorized metadata then share
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: true,
      metadataOnly: true,
      isImmutablePostedOrImported: true,
      hybridLocal: true,
    }),
    { mode: "save-metadata-then-share", label: "حفظ البيان وواتساب" },
  );

  // 4. Existing modified immutable/imported document -> block silent sharing of unsaved edits
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: true,
      metadataOnly: false,
      isImmutablePostedOrImported: true,
      hybridLocal: true,
    }),
    { mode: "block-unsaved-immutable", label: "إرسال واتساب" },
  );

  // 5. Existing modified editable draft -> save changes then share
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: true,
      metadataOnly: false,
      isImmutablePostedOrImported: false,
      hybridLocal: true,
    }),
    { mode: "save-and-share", label: "حفظ التعديل وواتساب" },
  );
});
