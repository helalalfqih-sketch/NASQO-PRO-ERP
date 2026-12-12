#!/usr/bin/env python3
"""Independent four-identifier acceptance manifest validation; no production mutation."""
from decimal import Decimal, ROUND_HALF_UP, localcontext
from pathlib import Path
import hashlib, json, sys

ROOT = Path(__file__).resolve().parent
path = ROOT / "FOUR-ID-DECISION-MATRIX-20261212.json"
doc = json.loads(path.read_text(encoding="utf-8"))
ids = ("ACC-001", "ACC-002", "INV-001", "JOURNAL-001")
assert doc["acceptance_source_sha"] == "7bbc553463d089e9a20841448ead077b9b8c2f5a"
entries = doc["identifiers"]
assert len(entries) == len(ids)
assert sorted(x["id"] for x in entries) == sorted(ids)
assert len(doc["evidence"]) >= 5
assert doc["independent_acceptance_total"] == 4

for x in entries:
    assert x["status"] in ("PARTIAL","BLOCKED","PASS","CLOSED")
    assert x["criteria"] and all(len(c)==3 for c in x["criteria"])
    missing = [c for c in x["criteria"] if c[1] not in ("PASS","PASS_SCOPED","PASS_WEB_ONLY","PASS_NATIVE_FFI","PASS_CURRENT")]
    # PASS_SCOPED and WEB_ONLY are not full closure approval.
    all_complete = all(c[1] == "PASS_CURRENT" for c in x["criteria"])
    if not all_complete:
        assert x["status"] != "CLOSED", (x["id"], "unproved closure")
        assert x["unresolved"], (x["id"], "missing explicit unresolved condition")
    assert x["owner"] and x["scope"]
    print(f"{x['id']} status={x['status']} criteria={len(x['criteria'])} incomplete={len(missing)}")

for result in doc["evidence"]:
    assert isinstance(result["run"],int)
    assert len(result["sha"]) == 40
    assert result["success"]
    for artifact in result.get("artifacts",[]):
        assert artifact["id"] > 0
        assert len(artifact["sha256"]) == 64

with localcontext() as ctx:
    ctx.prec=100
    q=Decimal("1")
    inventory_total = Decimal("2")*Decimal("1.00") + Decimal("1")*Decimal("1.01")
    inv_minor = int((inventory_total*100).to_integral_value(rounding=ROUND_HALF_UP))
    assert inv_minor == 301
    first_issue = int((Decimal(inv_minor)/Decimal(3)).to_integral_value(rounding=ROUND_HALF_UP))
    second_issue=inv_minor-first_issue
    assert (first_issue,second_issue)==(100,201)
    compound_debit=int((Decimal("115.55")*100).to_integral_value(rounding=ROUND_HALF_UP))
    compound_credits=int(((Decimal("100.48")+Decimal("15.07"))*100).to_integral_value(rounding=ROUND_HALF_UP))
    assert compound_debit==compound_credits==11555
    transfer=int((Decimal("12.34")*Decimal("3.75")*100).to_integral_value(rounding=ROUND_HALF_UP))
    assert transfer==4628
    anchors={"inventory_opening_plus_receipt_minor":inv_minor,
             "first_unit_cogs_minor":first_issue,"remaining_two_units_cogs_minor":second_issue,
             "compound_debit_minor":compound_debit,"compound_credit_minor":compound_credits,
             "fx_transfer_target_minor":transfer}

assert doc["independent_acceptance_passed"] == 0
assert doc["independent_reviewer_decision"] == "NO_PERMANENT_CLOSURE_PROPOSAL"
out=ROOT/"independent-oracle-and-closure-check.json"
out.write_text(json.dumps({"source_sha":doc["acceptance_source_sha"],
                           "decimal_oracle":"Python Decimal ROUND_HALF_UP (100 digit context)",
                           "anchors":anchors,"identifiers_checked":list(ids),
                           "authorized_registry_modified":False,
                           "permanent_closed_by_this_review":0,
                           "matrix_sha256":hashlib.sha256(path.read_bytes()).hexdigest()},
                           ensure_ascii=False,indent=2)+"\n")
print("PASS: 4 original identifiers, original source pinned, no premature closure, independent monetary oracle and evidence digests recorded.")
