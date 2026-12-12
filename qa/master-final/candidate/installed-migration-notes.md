# Installed Android SQLite schemas v1–6

**QA author** Codex / backup · «قسم ترحيب المستخدم» · NASQO-PRO-ERP · 12 December 2026, Asia/Aden.

**Target** [LocalDatabase onUpgrade at b1a0ee49db25993a79b18cfcde04da79216b1d27](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/b1a0ee49db25993a79b18cfcde04da79216b1d27/flutter_app/lib/services/local_database.dart). The standalone supplemental test is `installed_migration_qa_test.dart` (SHA-256 `04679ac3d9a620cf12db65ea618fe2c29faf103d7bcfb456a10f12fe6a672579`). This review does not authorize production deployment.

## Verified archive sources

All six revisions are ancestors of the target. I read their original database source from Git, checked `dbVersion`, collected the five base CREATE statements, expanded the exact onCreate helper calls in order and compared each prior DDL sequence to the matching prefix in the next version. I executed each version independently from an empty SQLite 3.53.1 in-memory connection with synthetic rows in every available application table. **6/6 schema creation and fixture checks passed** with `integrity_check = ok` and zero foreign key violations. The Python check enabled foreign-key enforcement when inserting all fixtures, including the first three versions.

| Schema | Archived database source | Tables | Seed rows | Normalized onCreate SQL SHA-256 |
|---|---|---:|---:|---|
| 1 | [506e126](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/506e1260e83102e07b75d3ab514a11f590eb29a5/flutter_app/lib/services/local_database.dart) | 5 | 7 | `958fd7a8401f00f0b0a4a0eeedee874d02cff84f9ef6d66ea01069a9bd9269a0` |
| 2 | [d50fa3f](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/d50fa3f305b5b6d37dc321f1d441f7edd2a34653/flutter_app/lib/services/local_database.dart) | 8 | 10 | `90aa1696845b1618dec6beb0536de4e59d8698c8dbf40f6b66c17e572e07cb2d` |
| 3 | [e6e7013](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/e6e7013956347636ed4243e5c018fdc1c01296ff/flutter_app/lib/services/local_database.dart) | 14 | 17 | `66a797d41e8fb932528f8f973453cabc1d11e37698fdcb4eb581317186f808c1` |
| 4 | [253b59d](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/253b59deeab3f3e16fc26be08afd11c2240133d4/flutter_app/lib/services/local_database.dart) | 14 | 17 | `cd18b49bb0e3e65eff2d8e82a5097e9f7086bcd7006bfaf1b6ae641360ca7b4f` |
| 5 | [04e97f2](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/04e97f2daa5f15c1b8f965f7bd033b94ff324f1e/flutter_app/lib/services/local_database.dart) | 16 | 19 | `34151271c1fd17b53c5d4c3e0823868030d5a751a6bf39a38c775650af508e8a` |
| 6 | [87b5c19](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/87b5c19cf41599a790b6b391611637856aaf09f3/flutter_app/lib/services/local_database.dart) | 17 | 20 | `4d029a23ac7472ad00919c6e4cdc099dfc4cacb98d10e486dc234519656fe4de` |

The SQL fingerprints cover the ordered DDL alone. For each db.execute literal, normalize whitespace using Python `" ".join(sql.split())`, then hash the UTF-8 statements with one LF after each. Version and PRAGMA configuration, fixture inserts, and the upgrade logic itself are outside that fingerprint. The archived sources contain DDL, not sample customer databases or signed APK files.

## Supplemental Flutter test

Install the QA file in the isolated evidence checkout at `flutter_app/test/installed_migration_qa_test.dart`, preserving the application's source. From `flutter_app` run

```sh
flutter test --no-pub --reporter expanded test/installed_migration_qa_test.dart
```

Each test starts with a new temporary file and opens it at the selected historical schema version. The v1 base layout, v3 accounting DDL with unconstrained invoice item ID, and v5 integer stock DDL are archived literals. The v2 sync, v4 document and v6 stock units/returns production helpers match the archived helper SQL byte for byte after normalization. Only the original v4–6 onConfigure paths explicitly enabled foreign keys. After closing the historical connection the test obtains `LocalDatabase.instance.database`, which runs the real target onUpgrade transaction. There is no downgrade, assignment of an old version to an existing database, or migration substitute.

For each of six versions, the test defines three synthetic cases.

1. Verify all original rows and expected added defaults, 26 target tables, foreign keys and fractional stock layout. Inspect projected company and appearance settings with malformed individual fields, reopen, post a purchase, verify journal totals and quantity, reopen and replay with the same operation key. Earlier versions without journals retain their original history without retrospective journal creation.
2. Inject a truncated newer workspace settings payload into the historical state table. This deliberate fault is independent of the fields early builds actually populated. Check Hybrid startup recovery, fiscal rejection of the purchase, raw-row preservation and reopen.
3. Set the formerly unconstrained ledger account ID to a missing account. Require explicit rejection and unchanged database version, schema and records on raw reopen.

**Execution boundary** The [CI run 48983135501](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48983135501/artifacts/16620423185) executed all 18 named FFI scenarios against b1a0ee4. No skipped or failed cases. The ZIP (SHA-256 1754f0d778f61c1561c131b8bcb9c1aae31df78653a2d268ad1b7845a01580a4) records the exact target, test events and exit status. The independent device reviewer compared the 25 schema statements with the six historical Git versions and separately checked populated tables and integrity. These are synthetic installation tests. The legacy private backup and the Android signed-upgrade contracts remain separate.
