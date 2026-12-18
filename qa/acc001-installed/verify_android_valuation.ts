/** V27.8 ACC-002 / INV-001 installed Android historical valuation, transfer, and dated reconciliation acceptance. */
import { _android, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Isolated CI emulator only');
const pkg = 'com.indexesstore.nasqo_pro_erp';
const out = 'acc001-installed-evidence';
const workspaceId = 'local-erp-workspace';
fs.mkdirSync(out, { recursive: true });

const adb = (...args: string[]) => execFileSync('adb', args, { timeout: 30000 }).toString().trim();
assert.match(adb('get-serialno'), /^emulator-/);
assert.equal(adb('shell', 'getprop', 'ro.kernel.qemu'), '1', 'Emulator only');
const sdk = adb('shell', 'getprop', 'ro.build.version.sdk');

function diagnostics() {
  for (const [name, args] of [
    ['valuation-logcat.txt', ['logcat', '-d', '-t', '1200']],
    ['valuation-activity.txt', ['shell', 'dumpsys', 'activity', 'activities']],
  ] as const) {
    try {
      fs.writeFileSync(`${out}/${name}`, execFileSync('adb', [...args], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }));
    } catch { /* best-effort */ }
  }
  try {
    fs.writeFileSync(`${out}/valuation-device.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }));
  } catch { /* best-effort */ }
}

async function connect() {
  const [device] = await _android.devices({ omitDriverInstall: true });
  assert(device, 'The isolated Android emulator must be attached');
  try {
    const view = await device.webView({ pkg }, { timeout: 60000 });
    const page = await view.page();
    page.setDefaultTimeout(25000);
    await page.waitForURL(/appassets\.androidplatform\.net/, { timeout: 30000 });
    return { device, page };
  } catch (error) {
    diagnostics();
    await device.close();
    throw error;
  }
}

async function command(page: Page, action: string, payload: unknown) {
  return page.evaluate(
    ({ action, payload }) =>
      new Promise<any>((resolve, reject) => {
        const w = window as any;
        const prior = w.__nasqoHybridReceive;
        const id = `val-qa-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => {
          w.__nasqoHybridReceive = prior;
          reject(new Error(`Native timeout: ${action}`));
        }, 25000);
        w.__nasqoHybridReceive = (raw: unknown) => {
          const r = typeof raw === 'string' ? JSON.parse(raw) : (raw as any);
          if (r.requestId === id) {
            clearTimeout(timer);
            w.__nasqoHybridReceive = prior;
            r.ok ? resolve(r.data) : reject(new Error(JSON.stringify(r.error)));
            return true;
          }
          return typeof prior === 'function' ? prior(raw) : false;
        };
        (w.NasqoHome ?? w.NasqoFlutterBridge).postMessage(
          JSON.stringify({ protocolVersion: '1.0.0', kind: 'request', requestId: id, action, payload, idempotencyKey: id }),
        );
      }),
    { action, payload },
  );
}

async function expectFreshHome(page: Page) {
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات', { timeout: 30000 });
}

// Start from clean app state inside the disposable emulator without touching acc001-installed-evidence.
adb('shell', 'am', 'force-stop', pkg);
adb('shell', 'pm', 'clear', pkg);
adb('shell', 'svc', 'wifi', 'disable');
adb('shell', 'svc', 'data', 'disable');
adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);

let { device, page } = await connect();
try {
  const setup = page.getByTestId('business-setup-modal');
  await expect(setup).toBeVisible({ timeout: 60000 });
  await setup.getByLabel('اسم المنشأة', { exact: true }).fill('QA V278 Valuation');
  const next = setup.getByRole('button', { name: 'التالي', exact: true });
  for (const heading of ['إعداد التشغيل', 'تفضيلاتي', 'المراجعة']) {
    await next.click();
    await expect(setup.locator('header small')).toContainText(heading);
  }
  await setup.getByRole('button', { name: 'إكمال التهيئة', exact: true }).click();
  await expect(setup).toBeHidden({ timeout: 30000 });
  await expectFreshHome(page);

  const initial = await command(page, 'getSnapshot', { workspaceId });
  const wh1 = initial.warehouses[0]?.id as string;
  assert(wh1, 'Primary warehouse must exist');

  const wh2Res = await command(page, 'saveWarehouse', { workspaceId, payload: { name: 'مخزن التقييم الفرعي' } });
  const wh2 = wh2Res.warehouse.id as string;
  assert(wh2 && wh2 !== wh1, 'Secondary warehouse must be created');

  const datedRes = await command(page, 'createInventoryItem', {
    workspaceId,
    payload: { name: 'صنف مؤرخ', sku: 'VAL-DATED', warehouseId: wh1, unit: 'حبة', quantity: 0, avgCost: 0, minThreshold: 0 },
  });
  const datedId = datedRes.item.id as string;

  const centsRes = await command(page, 'createInventoryItem', {
    workspaceId,
    payload: { name: 'صنف هللات', sku: 'VAL-CENTS', warehouseId: wh1, unit: 'حبة', quantity: 0, avgCost: 0, minThreshold: 0 },
  });
  const centsId = centsRes.item.id as string;

  // Confirm non-base-currency stock item creation is rejected at the native boundary.
  let foreignRejected = false;
  try {
    await command(page, 'createInventoryItem', {
      workspaceId,
      payload: { name: 'صنف دولار', sku: 'VAL-USD', warehouseId: wh1, unit: 'حبة', currencyCode: 'دولار', quantity: 0, avgCost: 0, minThreshold: 0 },
    });
  } catch (err) {
    foreignRejected = String(err).includes('VALIDATION_ERROR');
  }
  assert.equal(foreignRejected, true, 'Non-base-currency stock item must be rejected');

  const buy = (id: string, entryNumber: number, entryDate: string, inventoryItemId: string, quantity: number, price: number) => {
    const amount = Number((quantity * price).toFixed(2));
    return command(page, 'createLedgerEntry', {
      workspaceId,
      payload: {
        id,
        kind: 'invoice',
        invoiceContent: 'items',
        payment: 'cash',
        direction: 'credit',
        accountId: 'nasqo-default-sar-cash-supplier',
        warehouseId: wh1,
        currency: 'ريال',
        amount,
        entryNumber,
        entryDate,
        lines: [{ inventoryItemId, quantity, price, total: amount }],
      },
    });
  };

  // Buy 10 @ 100.00 (2026-01-01) and 10 @ 200.00 (2026-01-10) -> weighted avg 150.00.
  await buy('val-buy-1', 3101, '2026-01-01', datedId, 10, 100);
  await buy('val-buy-2', 3102, '2026-01-10', datedId, 10, 200);
  // Buy 1 @ 0.10 (2026-01-01) and 1 @ 0.20 (2026-01-02) -> exact 30 minor (0.30).
  await buy('val-cents-1', 3103, '2026-01-01', centsId, 1, 0.1);
  await buy('val-cents-2', 3104, '2026-01-02', centsId, 1, 0.2);

  // Inter-warehouse transfer of 4 units on 2026-01-12 (4 * 150 = 600.00 = 60000 minor).
  await command(page, 'createStockTransfer', {
    workspaceId,
    payload: {
      fromWarehouseId: wh1,
      toWarehouseId: wh2,
      transferDate: '2026-01-12',
      details: 'تحويل تقييم مؤرخ',
      lines: [{ inventoryItemId: datedId, quantity: 4, unitNum: 1 }],
    },
  });

  // Dated reconciliation adjustment on 2026-01-15: +1 unit @ 12.34 = +1234 minor.
  await command(page, 'postInventoryStockOperation', {
    workspaceId,
    payload: {
      operationKind: 'reconciliation',
      itemId: centsId,
      warehouseId: wh1,
      mode: 'delta',
      quantity: 1,
      unitNum: 1,
      unitCost: 12.34,
      currency: 'ريال',
      entryDate: '2026-01-15',
      details: 'جرد فعلي مؤرخ',
    },
  });

  const beforeReportsSnap = await command(page, 'getSnapshot', { workspaceId });
  const assertReports = async () => {
    const mid = await command(page, 'getInventoryMovementsReport', { workspaceId, options: { currency: 'ريال', toDate: '2026-01-05' } });
    const midDated1 = mid.itemRows.find((r: any) => r.id === datedId);
    const midDated2 = mid.itemRows.find((r: any) => r.name === 'صنف مؤرخ' && r.warehouseId === wh2);
    const midCents = mid.itemRows.find((r: any) => r.id === centsId);
    assert.equal(midDated1.historicalCostAvailability, 'verified');
    assert.equal(midDated1.historicalRemainingValueMinor, 100000);
    assert.equal(midDated1.historicalRemainingValue, 1000);
    assert.equal(midDated2.historicalRemainingValueMinor, 0);
    assert.equal(midCents.historicalRemainingValueMinor, 30);
    assert.equal(midCents.historicalRemainingValue, 0.3);
    assert.equal(mid.historicalValuation.totals.totalRemainingValueMinor, 100030);

    const beforeTx = await command(page, 'getInventoryMovementsReport', { workspaceId, options: { currency: 'ريال', toDate: '2026-01-11' } });
    assert.equal(beforeTx.itemRows.find((r: any) => r.id === datedId).historicalRemainingValueMinor, 300000);
    assert.equal(beforeTx.itemRows.find((r: any) => r.name === 'صنف مؤرخ' && r.warehouseId === wh2).historicalRemainingValueMinor, 0);
    assert.equal(beforeTx.historicalValuation.totals.totalRemainingValueMinor, 300030);

    const afterTx = await command(page, 'getInventoryMovementsReport', { workspaceId, options: { currency: 'ريال', toDate: '2026-01-13' } });
    assert.equal(afterTx.itemRows.find((r: any) => r.id === datedId).historicalRemainingValueMinor, 240000);
    assert.equal(afterTx.itemRows.find((r: any) => r.name === 'صنف مؤرخ' && r.warehouseId === wh2).historicalRemainingValueMinor, 60000);
    assert.equal(afterTx.historicalValuation.totals.totalRemainingValueMinor, 300030);

    const full = await command(page, 'getInventoryMovementsReport', { workspaceId, options: { currency: 'ريال' } });
    assert.equal(full.historicalValuation.totals.costAvailability, 'verified');
    assert.equal(full.historicalValuation.totals.totalRemainingValueMinor, 301264);
    assert.equal(full.historicalValuation.totals.totalRemainingValue, 3012.64);
    assert.equal(full.historicalValuation.totalsByCurrency[0].remainingValueMinor, 301264);
  };

  await assertReports();
  const afterReportsSnap = await command(page, 'getSnapshot', { workspaceId });
  assert.deepEqual(afterReportsSnap.inventory, beforeReportsSnap.inventory, 'Report queries must be read-only');
  assert.deepEqual(afterReportsSnap.ledger, beforeReportsSnap.ledger, 'Report queries must not mutate ledger');

  // Verify persistence across OS process restart.
  await device.close();
  adb('shell', 'am', 'force-stop', pkg);
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);
  ({ device, page } = await connect());
  await expectFreshHome(page);
  await assertReports();

  fs.writeFileSync(
    `${out}/valuation-decision.json`,
    JSON.stringify(
      {
        result: 'PASS',
        sdk,
        serial: adb('get-serialno'),
        checks: {
          datedReplayNoAvgCostSubstitution: { toDate: '2026-01-05', datedMinor: 100000, currentAvgCostWouldBe: 150000 },
          fractionalMinorAccumulation: { centsMinor: 30, centsDecimal: 0.3 },
          interWarehouseTransferConservation: { before: { wh1: 300000, wh2: 0 }, after: { wh1: 240000, wh2: 60000 }, totalMinor: 300030 },
          datedReconciliation: { deltaMinor: 1234, fullTotalMinor: 301264 },
          nonBaseCurrencyStockRejected: foreignRejected,
          readOnlyReportVerified: true,
          processRestartVerified: true,
        },
      },
      null,
      2,
    ),
  );
} catch (error) {
  fs.writeFileSync(`${out}/valuation-failure.txt`, String(error));
  diagnostics();
  throw error;
} finally {
  try { await device.close(); } catch { /* ignore */ }
}
