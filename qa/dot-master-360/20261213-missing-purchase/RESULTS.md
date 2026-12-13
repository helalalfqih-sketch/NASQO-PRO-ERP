# Missing as-of purchase fallback
Time 2026-12-13T04:17:50.621Z; exact PR #59 source ba43014bbce25f28099a85c16d75bd8d04587146, staged/remote tree ca7e5f251d78103d7fafa0f693cac225f321a703. Synthetic in-memory SQLite; command `env -u NASQO_SQLITE_PATH NODE_ENV=test node --test --test-reporter=tap historical-no-last-purchase-probe.mjs` (exact checkout in ./repo).
- Application opening command posted 1 unit @10 by 13 December. No purchase occurred by cutoff. Later transaction: 1 unit @30 on 14 December. Dated output moved from 10 to 20, qty stayed 1 and inventory GL remained 1000 minor. Both report reads leave snapshot unchanged. Expected: no later purchase in historical fallback. Exit 1; 0/1, no skip. Original earlier 2/2 remains green (past valid purchase exists).
- Confirmed fallback branch, not ledger mutation or Android verification. No product source change. Multi-currency fixture not attempted; first confirm it is allowed. Next implement truthful historical availability or explicit validated ledger basis without changing actual balances.
```
v24.24.0
d65e576fd33210554854a0f20a4eec48b8e2281048ac58e6214468243fadd4ea  historical-no-last-purchase-probe.mjs
33253959e1ee756cfdbee7e85f875e87cddac967247db693f27a1854bd1a2f97  historical-no-last-purchase.tap
4355a46b19d348dc2f57c046f8ef63d4538ebb936000f3c9ee954a27460dd865  historical-no-last-purchase.exit
```
