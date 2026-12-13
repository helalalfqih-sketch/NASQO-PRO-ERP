# CAT-PRICE-001 — open fail-first gate for the SQLite-backed Web pricing path

Baseline PR #59 `9ae8f637194756f70732cace64e47dcdcce60870` (exact tested staged tree `0129ae9ceb56e6a9fcca1697b40acd48a0b6a473`). Issue #50. Node 24.24.0. Local scratch SQLite; no HTTP, Android or source writes. The proposed field name `defaultPurchasePrice` is a fixture convention, not an existing contract. Uses actual normal SQLite item creation, a supported purchase posting, close/reopen and the extracted real `unitPriceForProduct` implementation. The legacy-only helper is stubbed, but not reached by these verified stock cases.

Command, from a scratch parent directory containing exact source checkout `repo/` and the probe: `env -u NASQO_SQLITE_PATH NODE_ENV=test node --test --test-reporter=tap catalog-real-default-probe.mjs`. Exit 1, 0/2, zero skip. The assertions before the failed purchase-default comparisons verified zero quantity/average/no journal for the empty card, then quantity 100, average 2400 and valuation 24000000 minor units after the purchase. Both restarts preserve the configured sale 3500. Purchase default 2500 is discarded; the real purchase-prefill outputs 0/0 empty and 2400/24000 after stock for each/ten-pack, not 2500/25000. No partial ledger mutation from the failed comparison.

Next safe implementation must keep commercial default nullable and separate from `avg_cost` and legacy `catalog_reference_cost`, confirm live API/update/snapshot/export contracts, preserve added unit settings and no-write accounting behavior, and add separately collected native Android and mounted form/draft evidence. Do not count the passing history-only mock as this test. This is not full CAT-PRICE acceptance.

Published files (machine path prefixes redacted in TAP):
```
abd858695cf81ab3a171a22b998c6aff133f7db74795570f570abcdba8362b77  catalog-real-default-probe.mjs
cee8d41254a3ce9915175eb735884d88e7b59bd466d175436d511098d8954be7  catalog-real-default-probe.public.tap
4355a46b19d348dc2f57c046f8ef63d4538ebb936000f3c9ee954a27460dd865  catalog-real-default-probe.exit
```
