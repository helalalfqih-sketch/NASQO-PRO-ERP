import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, test as base, type Locator, type Page, type Request } from '@playwright/test';

const root = '/api/db/workspace/local-erp-workspace';
const headers = { 'X-NASQO-CSRF': '1' };
const test = base.extend<{ db: DatabaseSync }>({
  db: async ({ baseURL, request }, use) => {
    expect(new URL(baseURL!).hostname).toBe('127.0.0.1');
    expect((await request.get(root)).status()).toBe(200);
    const db = new DatabaseSync('test-results/playwright-test.sqlite', { readOnly: true });
    try { await use(db); } finally { db.close(); }
  },
});
test.setTimeout(90_000);

async function seedAccount(page: Page) {
  const name = 'عميل صرف ' + randomUUID().slice(0, 8);
  const response = await page.request.post(root + '/accounts', {
    headers, data: { account: { name, category: 'clients', currency: 'ريال' } },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).account as { id: string; name: string };
}

async function home(page: Page) {
  await page.addInitScript(() => localStorage.setItem('nasqo-local-session-active', '1'));
  await page.goto('/?autostart=1');
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 30_000 });
}

async function newSale(page: Page, name: string) {
  await home(page);
  await page.getByTestId('home-action-sale').click();
  const form = page.getByTestId('invoice-modal');
  await form.getByLabel('آجل', { exact: true }).check();
  await form.getByTestId('invoice-account-trigger').click();
  await form.getByTestId('invoice-account-search').fill(name);
  await form.getByRole('option').filter({ hasText: name }).click();
  return form;
}

async function editInvoice(page: Page, account: string, number: number) {
  await home(page);
  await page.getByRole('button', { name: 'المزيد', exact: true }).click();
  await page.getByRole('button', { name: 'أدوات العمل الموسعة', exact: true }).click();
  await page.getByRole('button', { name: 'كشف حساب', exact: true }).click();
  await page.getByLabel('البحث عن الحساب').fill(account);
  await page.getByRole('option', { name: account, exact: true }).click();
  await page.getByRole('button', { name: 'موافق', exact: true }).click();
  await page.getByRole('button', { name: 'تعديل #' + number, exact: true }).click();
  return page.getByTestId('invoice-modal');
}

function financialRows(db: DatabaseSync) {
  return ['ledger_entries', 'invoice_lines', 'journal_entries', 'journal_entry_lines', 'inventory_items']
    .map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
}

const rateInput = (form: Locator) => form.getByLabel('سعر صرف الفاتورة', { exact: true });

async function rejectRates(page: Page, form: Locator, db: DatabaseSync, values: string[]) {
  const before = financialRows(db);
  const writes: string[] = [];
  const onRequest = (req: Request) => {
    if (['POST', 'PATCH'].includes(req.method()) && new URL(req.url()).pathname.startsWith(root + '/ledger')) {
      writes.push(req.method());
    }
  };
  page.on('request', onRequest);
  try {
    for (const raw of values) {
      await rateInput(form).fill(raw);
      // Both buttons must validate before writing or opening a share target.
      await form.getByTestId(raw === '٠' ? 'invoice-save-whatsapp-btn' : 'invoice-save-btn').click();
      await expect(form.getByRole('alert')).toContainText('سعر صرف');
      await expect(rateInput(form)).toHaveAttribute('aria-invalid', 'true');
      await expect(rateInput(form)).toBeFocused();
      await expect(rateInput(form)).toHaveValue(raw);
      await expect(page.locator('.app-toast').filter({ hasText: /تم (حفظ|تعديل).*بنجاح/ })).toHaveCount(0);
      expect(writes).toEqual([]);
      expect(financialRows(db)).toEqual(before);
    }
  } finally { page.off('request', onRequest); }
}

async function save(page: Page, form: Locator, method: string, path: string) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === path),
    form.getByTestId('invoice-save-btn').click(),
  ]);
  return response;
}

test('create rejects invalid FX before posting and persists the exact Arabic decimal', async ({ page, db }) => {
  const account = await seedAccount(page);
  const form = await newSale(page, account.name);
  await form.getByLabel('حرة', { exact: true }).check();
  await form.getByRole('button', { name: 'مبلغ فقط', exact: true }).click();
  await form.getByLabel('إجمالي مبلغ الفاتورة', { exact: true }).fill('50');
  await expect(rateInput(form)).toHaveValue('1');
  await rejectRates(page, form, db, ['0', '٠', '-1', '-٢', '', '0.00001', '1.00000000000000001', '1e3']);
  await rateInput(form).fill('١٫٢٣٤٥٦٧٨٩');
  const response = await save(page, form, 'POST', root + '/ledger');
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON().entry.exchangeRate).toBe(1.23456789);
  const { entry } = await response.json();
  expect(entry.exchangeRate).toBe(1.23456789);
  await expect(form).toHaveCount(0);
  expect(db.prepare('SELECT amount, exchange_rate, posting_status, raw_dain, raw_madin FROM ledger_entries WHERE account_id=?')
    .all(account.id)).toEqual([{ amount: 50, exchange_rate: 1.23456789, posting_status: 'posted', raw_dain: 50, raw_madin: 0 }]);
  await page.reload();
  const workspace = await (await page.request.get(root)).json();
  expect(workspace.ledger.find((e: { id: string }) => e.id === entry.id).exchangeRate).toBe(1.23456789);
});

test('editing a draft retains its original FX on rejection and stores the valid lower boundary', async ({ page, db }) => {
  const account = await seedAccount(page);
  const seeded = await page.request.post(root + '/ledger', { headers, data: { entry: {
    accountId: account.id, accountName: account.name, kind: 'invoice', direction: 'debit', payment: 'credit',
    currency: 'ريال', exchangeRate: 2.1234567, amount: 50, invoiceContent: 'free', postingStatus: 'draft',
    typeLabel: 'فاتورة بيع آجل', entryNumber: 9178, entryDate: '2026-11-18',
  } } });
  expect(seeded.status()).toBe(201);
  const { entry } = await seeded.json();
  const form = await editInvoice(page, account.name, entry.entryNumber);
  await expect(rateInput(form)).toHaveValue('2.1234567');
  await rejectRates(page, form, db, ['', '0', '٠', '-0.5', '-٠٫٥']);
  await rateInput(form).fill('0.0001');
  const response = await save(page, form, 'PATCH', root + '/ledger/' + entry.id);
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().entry.exchangeRate).toBe(0.0001);
  await expect(form).toHaveCount(0);
  expect(db.prepare('SELECT id, amount, exchange_rate, posting_status FROM ledger_entries WHERE account_id=?')
    .all(account.id)).toEqual([{ id: entry.id, amount: 50, exchange_rate: 0.0001, posting_status: 'draft' }]);
  await editInvoice(page, account.name, entry.entryNumber);
  await expect(rateInput(form)).toHaveValue('0.0001');
});

test('default FX posts one balanced stock sale and rejected edits preserve its stock and journal', async ({ page, db }) => {
  const account = await seedAccount(page);
  const warehouseResponse = await page.request.post(root + '/warehouses', {
    headers, data: { warehouse: { name: 'مخزن ' + account.name } },
  });
  expect(warehouseResponse.status()).toBe(201);
  const { warehouse } = await warehouseResponse.json();
  const productResponse = await page.request.post(root + '/inventory', { headers, data: { item: {
    name: 'صنف ' + account.name, warehouseId: warehouse.id, unit: 'حبة', quantity: 10, avgCost: 100,
  } } });
  expect(productResponse.status()).toBe(201);
  const { item } = await productResponse.json();
  const form = await newSale(page, account.name);
  await form.getByLabel('مخزن الفاتورة').selectOption(warehouse.id);
  await form.getByTestId('invoice-item-search').fill(item.name);
  await form.getByRole('option').filter({ hasText: item.name }).click();
  await form.getByLabel('كمية السطر 1', { exact: true }).fill('2');
  await form.getByLabel('سعر السطر 1', { exact: true }).fill('150');
  await expect(rateInput(form)).toHaveValue('1');
  const response = await save(page, form, 'POST', root + '/ledger');
  expect(response.status()).toBe(201);
  const { entry } = await response.json();
  expect(entry.exchangeRate).toBe(1);
  await expect(form).toHaveCount(0);
  const journal = db.prepare('SELECT id, total_debit_minor, total_credit_minor FROM journal_entries WHERE source_ledger_id=?').all(entry.id);
  expect(journal).toHaveLength(1);
  expect(journal[0]).toMatchObject({ total_debit_minor: 50000, total_credit_minor: 50000 });
  const legs = db.prepare('SELECT debit_minor, credit_minor FROM journal_entry_lines WHERE journal_id=? ORDER BY debit_minor, credit_minor')
    .all(journal[0].id);
  expect(legs.map(l => [l.debit_minor, l.credit_minor])).toEqual([[0, 20000], [0, 30000], [20000, 0], [30000, 0]]);
  expect(db.prepare('SELECT quantity FROM inventory_items WHERE id=?').get(item.id)?.quantity).toBe(8);
  const before = financialRows(db);
  await editInvoice(page, account.name, entry.entryNumber);
  await rejectRates(page, form, db, ['0']);
  await rateInput(form).fill('1.25');
  const denied = await save(page, form, 'PATCH', root + '/ledger/' + entry.id);
  expect(denied.status()).toBe(400);
  await expect(form.getByTestId('invoice-validation-error')).toContainText('لا يمكن تعديل قيد مرحّل');
  await expect(page.locator('.app-toast').filter({ hasText: /تم تعديل.*بنجاح/ })).toHaveCount(0);
  expect(financialRows(db)).toEqual(before);
});
