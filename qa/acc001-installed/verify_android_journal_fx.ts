/** V28.0 JOURNAL-001 Policy A installed Android realized FX gain/loss acceptance (Cases A, B, C, fiscal lock, restart). */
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
    ['journal-fx-logcat.txt', ['logcat', '-d', '-t', '1200']],
    ['journal-fx-activity.txt', ['shell', 'dumpsys', 'activity', 'activities']],
  ] as const) {
    try {
      fs.writeFileSync(`${out}/${name}`, execFileSync('adb', [...args], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }));
    } catch { /* best-effort */ }
  }
  try {
    fs.writeFileSync(`${out}/journal-fx-device.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }));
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

async function command(page: Page, action: string, payload: unknown, idempotencyKey?: string) {
  return page.evaluate(
    ({ action, payload, idempotencyKey }) =>
      new Promise<any>((resolve, reject) => {
        const w = window as any;
        const prior = w.__nasqoHybridReceive;
        const id = `fx-qa-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const key = idempotencyKey ?? id;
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
          JSON.stringify({ protocolVersion: '1.0.0', kind: 'request', requestId: id, action, payload, idempotencyKey: key }),
        );
      }),
    { action, payload, idempotencyKey },
  );
}

async function expectReject(page: Page, action: string, payload: unknown, label: string) {
  let rejected = false;
  try {
    await command(page, action, payload);
  } catch (err) {
    rejected = String(err).includes('VALIDATION_ERROR');
  }
  assert.equal(rejected, true, `Expected VALIDATION_ERROR for ${label}`);
}

async function expectFreshHome(page: Page) {
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات', { timeout: 30000 });
}

// Start from clean app state inside the disposable emulator without touching prior evidence files.
adb('shell', 'am', 'force-stop', pkg);
adb('shell', 'pm', 'clear', pkg);
adb('shell', 'svc', 'wifi', 'disable');
adb('shell', 'svc', 'data', 'disable');
adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);

let { device, page } = await connect();
try {
  const setup = page.getByTestId('business-setup-modal');
  await expect(setup).toBeVisible({ timeout: 60000 });
  await setup.getByLabel('اسم المنشأة', { exact: true }).fill('QA V280 Journal FX');
  const next = setup.getByRole('button', { name: 'التالي', exact: true });
  for (const heading of ['إعداد التشغيل', 'تفضيلاتي', 'المراجعة']) {
    await next.click();
    await expect(setup.locator('header small')).toContainText(heading);
  }
  await setup.getByRole('button', { name: 'إكمال التهيئة', exact: true }).click();
  await expect(setup).toBeHidden({ timeout: 30000 });
  await expectFreshHome(page);

  // Before any FX operation, non-FX hydration must leave FX system accounts unprovisioned (zero upgrade diff)
  const initialState = await command(page, 'getFxSettlementState', { workspaceId });
  assert.equal(initialState.fxAccounts.fxGain, null);
  assert.equal(initialState.fxAccounts.fxLoss, null);

  // Provision USD currency + customer & supplier accounts
  await command(page, 'saveCurrency', {
    workspaceId,
    payload: { name: 'دولار', symbol: 'USD', nameSecondary: '', ratePrimary: 530, rateSecondary: 535 },
  });
  const custRes = await command(page, 'saveAccount', {
    workspaceId,
    payload: { name: 'عميل فرق صرف أ', category: 'clients', currency: 'دولار', isCashAccount: false, openingBalance: 0 },
  });
  const suppRes = await command(page, 'saveAccount', {
    workspaceId,
    payload: { name: 'مورد فرق صرف ب', category: 'purchases', currency: 'دولار', isCashAccount: false, openingBalance: 0 },
  });
  const custId = custRes.account.id as string;
  const suppId = suppRes.account.id as string;
  const cashId = 'nasqo-system-sar-cash';

  // CASE A: 100 USD x 530 = 53,000 YER -> full settle 100 USD x 540 = 54,000 YER -> Gain 1,000 YER
  const caseAInvPayload = {
    id: 'and-caseA-inv', accountId: custId, direction: 'debit', currency: 'دولار',
    amount: 100, exchangeRate: 530, entryDate: '2026-02-01', entryNumber: 9101, documentNumber: 'AND-FX-A',
  };
  const caseAInv = await command(page, 'postForeignObligation', { workspaceId, payload: caseAInvPayload }, 'idem-and-caseA-inv');
  assert.equal(caseAInv.obligation.originalCarryingMinor, 5300000);
  assert.equal(caseAInv.fxGainAccountId, 'nasqo-system-sar-fxGain');
  assert.equal(caseAInv.fxLossAccountId, 'nasqo-system-sar-fxLoss');
  const afterProv = await command(page, 'getFxSettlementState', { workspaceId });
  assert.equal(afterProv.fxAccounts.fxGain?.id, 'nasqo-system-sar-fxGain');
  assert.equal(afterProv.fxAccounts.fxLoss?.id, 'nasqo-system-sar-fxLoss');
  // Idempotent retry produces exact same ID without duplicating
  const caseAInvRetry = await command(page, 'postForeignObligation', { workspaceId, payload: caseAInvPayload }, 'idem-and-caseA-inv');
  assert.equal(caseAInvRetry.id, 'and-caseA-inv');

  const caseASettle = await command(page, 'settleForeignObligation', {
    workspaceId,
    payload: {
      id: 'and-caseA-s1', obligationId: 'and-caseA-inv', currency: 'دولار',
      amount: 100, exchangeRate: 540, cashAccountId: cashId, entryDate: '2026-02-05', entryNumber: 9102,
    },
  });
  assert.equal(caseASettle.settlement.settledFunctionalMinor, 5400000);
  assert.equal(caseASettle.settlement.carryingRelievedMinor, 5300000);
  assert.equal(caseASettle.settlement.fxGainMinor, 100000);
  assert.equal(caseASettle.settlement.fxLossMinor, 0);
  assert.equal(caseASettle.obligation.remainingForeignMinor, 0);

  // Over-settlement must be rejected
  await expectReject(page, 'settleForeignObligation', {
    workspaceId,
    payload: { id: 'and-caseA-over', obligationId: 'and-caseA-inv', currency: 'دولار', amount: 1, exchangeRate: 540, cashAccountId: cashId, entryDate: '2026-02-06' },
  }, 'over-settlement');

  // CASE B: 100 USD x 530 = 53,000 YER -> 60 USD x 540 (Loss 600) + 40 USD x 525 (Gain 200) -> Remaining 0
  await command(page, 'postForeignObligation', {
    workspaceId,
    payload: {
      id: 'and-caseB-inv', accountId: suppId, direction: 'credit', currency: 'دولار',
      amount: 100, exchangeRate: 530, entryDate: '2026-02-01', entryNumber: 9103, documentNumber: 'AND-FX-B',
    },
  });
  const caseB1 = await command(page, 'settleForeignObligation', {
    workspaceId,
    payload: {
      id: 'and-caseB-s1', obligationId: 'and-caseB-inv', currency: 'دولار',
      amount: 60, exchangeRate: 540, cashAccountId: cashId, entryDate: '2026-02-03', entryNumber: 9104,
    },
  });
  assert.equal(caseB1.settlement.carryingRelievedMinor, 3180000);
  assert.equal(caseB1.settlement.fxLossMinor, 60000);
  assert.equal(caseB1.settlement.fxGainMinor, 0);
  assert.equal(caseB1.obligation.remainingForeignMinor, 4000);

  // Cross-currency substitution rejected
  await expectReject(page, 'settleForeignObligation', {
    workspaceId,
    payload: { id: 'and-caseB-eur', obligationId: 'and-caseB-inv', currency: 'يورو', amount: 40, exchangeRate: 525, cashAccountId: cashId, entryDate: '2026-02-04' },
  }, 'cross-currency');

  const caseB2 = await command(page, 'settleForeignObligation', {
    workspaceId,
    payload: {
      id: 'and-caseB-s2', obligationId: 'and-caseB-inv', currency: 'دولار',
      amount: 40, exchangeRate: 525, cashAccountId: cashId, entryDate: '2026-02-07', entryNumber: 9105,
    },
  });
  assert.equal(caseB2.settlement.carryingRelievedMinor, 2120000);
  assert.equal(caseB2.settlement.settledFunctionalMinor, 2100000);
  assert.equal(caseB2.settlement.fxGainMinor, 20000);
  assert.equal(caseB2.obligation.remainingForeignMinor, 0);
  assert.equal(caseB2.obligation.remainingCarryingMinor, 0);

  // CASE C: return at historical rate (zero FX) + settlement reversal reversing FX leg
  await command(page, 'postForeignObligation', {
    workspaceId,
    payload: {
      id: 'and-caseC-inv', accountId: custId, direction: 'debit', currency: 'دولار',
      amount: 100, exchangeRate: 530, entryDate: '2026-02-08', entryNumber: 9106,
    },
  });
  await expectReject(page, 'returnForeignObligation', {
    workspaceId,
    payload: { id: 'and-caseC-badrate', obligationId: 'and-caseC-inv', amount: 100, exchangeRate: 540, entryDate: '2026-02-09' },
  }, 'wrong-historical-rate-return');
  const caseCRet = await command(page, 'returnForeignObligation', {
    workspaceId,
    payload: { id: 'and-caseC-ret', obligationId: 'and-caseC-inv', amount: 100, entryDate: '2026-02-09', entryNumber: 9107 },
  });
  assert.equal(caseCRet.historicalRate, 530);
  assert.equal(caseCRet.carryingReversedMinor, 5300000);
  assert.equal(caseCRet.fxGainMinor, 0);
  assert.equal(caseCRet.fxLossMinor, 0);

  const revA = await command(page, 'reverseFxSettlement', {
    workspaceId,
    payload: { id: 'and-rev-caseA', settlementId: 'and-caseA-s1', entryDate: '2026-02-10', entryNumber: 9108 },
  });
  assert.equal(revA.obligation.remainingForeignMinor, 10000);
  assert.equal(revA.obligation.remainingCarryingMinor, 5300000);
  await expectReject(page, 'reverseFxSettlement', {
    workspaceId,
    payload: { id: 'and-rev-caseA-dup', settlementId: 'and-caseA-s1', entryDate: '2026-02-10' },
  }, 'double-settlement-reversal');

  // Closed fiscal period rejection
  await command(page, 'saveWorkspaceSettings', {
    workspaceId,
    updates: { closedUntilDate: '2026-01-31' },
  });
  await expectReject(page, 'postForeignObligation', {
    workspaceId,
    payload: { id: 'and-closed', accountId: custId, direction: 'debit', currency: 'دولار', amount: 10, exchangeRate: 530, entryDate: '2026-01-31' },
  }, 'closed-fiscal-period');

  // Restart OS process and verify durable persistence
  await device.close();
  adb('shell', 'am', 'force-stop', pkg);
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);
  ({ device, page } = await connect());
  await expectFreshHome(page);

  const afterRestartB = await command(page, 'getFxSettlementState', {
    workspaceId, obligationId: 'and-caseB-inv', settlementId: 'and-caseB-s2',
  });
  assert.equal(afterRestartB.obligation.remainingForeignMinor, 0);
  assert.equal(afterRestartB.settlement.fxGainMinor, 20000);
  assert.equal(afterRestartB.journalLines.length, 3);
  const sumD = afterRestartB.journalLines.reduce((s: number, l: any) => s + Number(l.debit_minor), 0);
  const sumC = afterRestartB.journalLines.reduce((s: number, l: any) => s + Number(l.credit_minor), 0);
  assert.equal(sumD, sumC);
  assert.equal(sumD, 2120000);

  const afterRestartA = await command(page, 'getFxSettlementState', {
    workspaceId, obligationId: 'and-caseA-inv', settlementId: 'and-caseA-s1',
  });
  assert.equal(afterRestartA.obligation.remainingForeignMinor, 10000);
  assert.equal(afterRestartA.settlement.reversedBy, 'and-rev-caseA');

  fs.writeFileSync(
    `${out}/journal-fx-decision.json`,
    JSON.stringify(
      {
        result: 'PASS',
        policy: 'A',
        sdk,
        serial: adb('get-serialno'),
        checks: {
          systemFxAccounts: { fxGain: 'nasqo-system-sar-fxGain', fxLoss: 'nasqo-system-sar-fxLoss' },
          caseA_realizedGainMinor: 100000,
          caseB_partialLossMinor: 60000,
          caseB_partialGainMinor: 20000,
          caseB_remainingPayableMinor: 0,
          caseC_returnHistoricalRate: 530,
          caseC_returnFxMinor: 0,
          caseC_settlementReversalRestoredMinor: 5300000,
          guardsRejected: ['over-settlement', 'cross-currency', 'wrong-historical-rate-return', 'double-settlement-reversal', 'closed-fiscal-period'],
          idempotentRetryVerified: true,
          processRestartVerified: true,
        },
      },
      null,
      2,
    ),
  );
} catch (error) {
  fs.writeFileSync(`${out}/journal-fx-failure.txt`, String(error));
  diagnostics();
  throw error;
} finally {
  try { await device.close(); } catch { /* ignore */ }
}
