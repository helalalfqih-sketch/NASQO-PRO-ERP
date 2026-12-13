import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Public test input with the same table volumes and review categories as the
 * historical compatibility case. All row contents and identifiers are generated.
 * Never load, sample, or export an actual customer backup here.
 */
export function syntheticLegacy(): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-generated-"));
  const file = join(dir, "synthetic.sqlite");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TEMP TABLE seq AS
        WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 13536)
        SELECT i FROM n;
      CREATE TABLE boxes (id INTEGER PRIMARY KEY, name TEXT);
      INSERT INTO boxes SELECT i, CASE WHEN i = 1 THEN 'العملاء' ELSE 'مجموعة تجريبية ' || i END FROM seq WHERE i <= 11;
      CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, details TEXT, type INTEGER, phone TEXT,
                              lim REAL, phon TEXT, msg INTEGER, msgway INTEGER);
      INSERT INTO customers SELECT i, 'عميل تجريبي ' || i, '', 1, '', 0, '', 0, 0 FROM seq WHERE i <= 125;
      CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT, details TEXT, state INTEGER);
      INSERT INTO stores SELECT i, 'مخزن تجريبي ' || i, '', 1 FROM seq WHERE i <= 5;
      CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price REAL, barcode TEXT, price2 REAL, unit TEXT);
      INSERT INTO products SELECT i, 'صنف تجريبي ' || i, 10, 'NASQO-SYN-' || i, 7.25, 'حبة' FROM seq WHERE i <= 1402;
      CREATE TABLE currencies (id INTEGER PRIMARY KEY, name TEXT);
      INSERT INTO currencies VALUES (1, 'ريال');
      CREATE TABLE cboxes (id INTEGER PRIMARY KEY, name TEXT, cur INTEGER);
      INSERT INTO cboxes SELECT i, 'صندوق تجريبي ' || i, 1 FROM seq WHERE i <= 3;

      -- 5,312 invoices and 3,391 vouchers. Customer 1 only owns invoice 1,
      -- making its three product lines and one service identifiable after reload.
      CREATE TABLE input_move (id INTEGER PRIMARY KEY, bill TEXT, per_id INTEGER REFERENCES customers(id),
        bill_type INTEGER, bstate INTEGER, year INTEGER, month INTEGER, day INTEGER,
        dain REAL, madin REAL, cur INTEGER, details TEXT, ref TEXT);
      INSERT INTO input_move
        SELECT i, 'SYN-' || i, CASE WHEN i = 1 THEN 1 ELSE 2 + (i-2) % 124 END,
          CASE WHEN i <= 5312 THEN 2 + (i-1) % 6 ELSE 1 END, 1, 2026, 1, 15,
          CASE WHEN i <= 258 THEN 35 WHEN i <= 2912 THEN 30 ELSE 20 END,
          0, 1, 'حركة تجريبية ' || i, NULL FROM seq WHERE i <= 8703;
      -- Deliberate ambiguous amounts and unknown currencies for audit warnings.
      UPDATE input_move SET madin = 1 WHERE id BETWEEN 2 AND 2326;
      UPDATE input_move SET dain = 0 WHERE id IN (5309,5310) OR id BETWEEN 5329 AND 5334;
      UPDATE input_move SET cur = 2 WHERE id BETWEEN 5303 AND 5308 OR id = 5335;
      -- Eight voucher pairs, the last two deliberately out of balance.
      UPDATE input_move SET ref = 'PAIR-' || ((id-5313)/2) WHERE id BETWEEN 5313 AND 5328;
      UPDATE input_move SET dain = 0, madin = CASE WHEN id <= 5324 THEN 20 ELSE 19 END
        WHERE id BETWEEN 5313 AND 5328 AND id % 2 = 0;

      CREATE TABLE bill_details (id INTEGER PRIMARY KEY, bill_id INTEGER REFERENCES input_move(id),
        prod_id INTEGER REFERENCES products(id), store_id INTEGER REFERENCES stores(id),
        unit TEXT, amount REAL, price REAL, discount REAL, total REAL);
      INSERT INTO bill_details
        SELECT i, 1 + (i-1) % 5312, 1 + (i-1) % 1402, 1 + ((i-1) % 1402) % 5, 'حبة', 1, 10, 0, 10 FROM seq;
      CREATE TABLE bill_details2 (id INTEGER PRIMARY KEY, bill_id INTEGER REFERENCES input_move(id),
        details TEXT, total REAL, amount REAL, price REAL, unit TEXT);
      INSERT INTO bill_details2 SELECT i, i, 'خدمة تجريبية ' || i, 5, 1, 5, 'خدمة' FROM seq WHERE i <= 258;
      CREATE TABLE store_trans AS SELECT i AS id, 1 AS store_id1, 2 AS store_id2,
        '2026-01-16' AS date, 1 AS type FROM seq WHERE i <= 25;
      CREATE TABLE trans_details AS SELECT id, 1 + (id-1) % 25 AS bill_id, prod_id, amount, unit
        FROM bill_details WHERE id <= 1373;
      CREATE TABLE bin AS SELECT * FROM input_move WHERE id <= 172;
      CREATE TABLE bin_bill_details AS SELECT * FROM bill_details WHERE id <= 270;
      UPDATE bin_bill_details SET bill_id = 1 + (id-1) % 172;
      CREATE TABLE bin_bill_details2 AS SELECT * FROM bill_details2 WHERE id <= 26;
      CREATE TABLE offers AS SELECT * FROM input_move WHERE id <= 4;
      CREATE TABLE offer_bill_details AS SELECT * FROM bill_details WHERE id <= 85;
      UPDATE offer_bill_details SET bill_id = 1 + (id-1) % 4;
      CREATE TABLE alerts AS SELECT i AS id, i AS per_id, '2026-01-16' AS mdate, 'تنبيه تجريبي' AS det
        FROM seq WHERE i <= 2;
      CREATE TABLE offer_bill_details2 AS SELECT * FROM bill_details2 WHERE 0;
      CREATE TABLE prems (id INTEGER PRIMARY KEY, per_id INTEGER, amount REAL);
      CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);
      CREATE TABLE permissions (id INTEGER PRIMARY KEY, user_id INTEGER);
      CREATE TABLE settings (id INTEGER PRIMARY KEY, name TEXT, value TEXT);
    `);
    db.prepare("VACUUM INTO ?").run(file);
    return readFileSync(file);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
