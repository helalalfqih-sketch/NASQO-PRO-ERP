#!/usr/bin/env python3
"""Independent ACC-002 fixed-point oracle; no float used to compute expectations."""
import argparse
import json
import sys
from decimal import Decimal, localcontext, ROUND_HALF_UP
from pathlib import Path

def oracle_minor(v):
    values = [Decimal(s) for s in v["inputs"]]
    operation = v["operation"]
    if operation in ("add", "sum"):
        amount = sum(values, Decimal(0))
    elif operation == "subtract":
        amount = values[0] - values[1]
    elif operation == "round":
        amount = values[0]
    elif operation in ("multiply", "fx"):
        amount = values[0] * values[1]
    elif operation == "divide":
        amount = values[0] / values[1]
    else:
        raise AssertionError("Unknown decimal operation " + operation)
    return str(int((amount * Decimal(100)).to_integral_value(rounding=ROUND_HALF_UP)))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vectors", required=True)
    ap.add_argument("--web", required=True)
    ap.add_argument("--native", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    vectors = json.loads(Path(args.vectors).read_text())
    web = json.loads(Path(args.web).read_text())
    native = json.loads(Path(args.native).read_text())
    assert web["source"] == native["source"] == "7bbc553463d089e9a20841448ead077b9b8c2f5a"
    assert vectors["currency_scale"] == 2
    assert vectors["rounding"] == "HALF_UP_TIES_AWAY_FROM_ZERO"

    results = []
    web_by = {(x["path"], x["id"]):x for x in web["cases"]}
    native_by = {x["id"]:x for x in native["cases"]}
    assert len(web_by) == len(vectors["vectors"]) * 2
    assert len(native_by) == len(vectors["vectors"])

    with localcontext() as ctx:
        ctx.prec = 100
        for v in vectors["vectors"]:
            independent = oracle_minor(v)
            assert independent == v["expected_minor"], ("Fixture oracle mismatch",v["id"])
            case = {"id": v["id"], "operation": v["operation"], "expected_minor": independent}
            for platform, key in [
                ("web_server", ("WEB_SERVER_SQLITE_MATH",v["id"])),
                ("web_client", ("WEB_CLIENT_MATH",v["id"])),
            ]:
                row = web_by[key]
                assert row["expected_minor"] == independent
                assert row["actual_minor"] == independent,(v["id"],platform,row)
                case[platform + "_minor"] = row["actual_minor"]
            n = native_by[v["id"]]
            assert n["actual_minor"] == n["expected_minor"] == independent,(v["id"],"flutter_native",n)
            case["flutter_native_minor"] = n["actual_minor"]
            results.append(case)

    historic = web["historical_sqlite"]
    assert historic and historic["restore_equivalent"] and historic["altered_checksum_valid_restore_rejected"] and historic["persisted_after_restart"]
    assert historic["before_sha256"] == historic["after_restart_sha256"]
    ws = historic["actual_sqlite"]
    expected_db = historic["expected_exact"]
    web_actual = {
        "opening_balance": ws["account"]["opening_balance"],
        "credit_limit": ws["account"]["credit_limit"],
        "avg_cost": ws["item"]["avg_cost"],
        "exchange_rate": ws["journal"]["exchange_rate"],
    }
    for k, raw in expected_db.items():
        assert Decimal(str(web_actual[k])) == Decimal(raw), ("Web SQL historical precision",k)
    nh = native["historic"]
    assert nh["preserved_after_restore"] and nh["sqlite_integrity"] == "ok"
    assert nh["before_backup_sha256"] == nh["after_backup_sha256"]
    for k, raw in nh["expected_exact"].items():
        assert Decimal(nh["actual_exact"][k]) == Decimal(raw),("Native SQLite historical precision",k)
    bridge = native["bridge"]
    assert bridge["invalid_raw_token_rejected"]
    assert bridge["before_and_after_backup_identical"]
    assert bridge["actual_sqlite_callback_writes"] == 0
    assert web["bridge"][0]["rejected_lossy_number"] is True
    assert web["bridge"][0]["accepted_string"] is True

    output = {
        "schema":"nasqo.acc002.exact-evidence.v1",
        "application_source_sha":web["source"],
        "oracle":"Python decimal.Decimal arbitrary precision, ROUND_HALF_UP, never floating point",
        "vector_count":len(results),
        "platform_assertions":len(results)*3,
        "vectors":results,
        "historical":{"web":web_actual,"native":nh["actual_exact"],
                      "web_sqlite_snapshot_sha256":historic["after_restart_sha256"],
                      "native_backup_sha256":nh["after_backup_sha256"]},
        "bridge":{"web_inbound_validation":"PASS isolated JS message contract",
                  "native_ffi_protocol_dispatch":"PASS real SQLite, synthetic",
                  "installed_android_webview":"NOT_TESTED"},
        "private_historical_customer_fixtures":"UNAVAILABLE_NOT_TESTED",
        "permanent_ACC_002_decision":"PARTIAL_NOT_CLOSED",
        "regression":"No production application files modified in this evidence branch"
    }
    dest=Path(args.out)
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n")
    print(f"ACC-002 exact oracle: {len(results)} vectors x 3 methods = {len(results)*3} monetary comparisons; historical Web and Native SQLite + FFI bridge PASS.")
    print("Decision: PARTIAL, pending installed Android WebView and unavailable mandatory private historical acceptance.")

if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        print("ACC-002 independent oracle FAIL: " + repr(exc), file=sys.stderr)
        raise
