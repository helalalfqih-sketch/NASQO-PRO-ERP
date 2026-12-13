#!/usr/bin/env python3
"""Validate repository ERP framework structure; never certify product acceptance."""
import argparse
import json
import re
from pathlib import Path

BASE = "docs/erp-governance/"
EXPECTED = {
    "ERP-DOMAIN": "nasqo-erp-domain-contract",
    "ACCOUNTING": "nasqo-accounting-integrity",
    "INVENTORY": "nasqo-inventory-engine",
    "INVOICE": "nasqo-invoice-workflows",
    "UX": "nasqo-ux-simplicity",
    "DATABASE": "nasqo-database-integrity",
    "LEGACY": "nasqo-legacy-compatibility",
    "FULL-QA": "nasqo-full-product-acceptance",
    "RUNTIME": "nasqo-runtime-reliability",
    "RELEASE": "nasqo-global-release",
}
REUSED = {"ERP-DOMAIN", "FULL-QA", "RUNTIME"}
REQUIRED_SECTIONS = ("## Audit and plan", "## Implementation invariants", "## Executable acceptance", "## Evidence and handoff")
SHA = re.compile(r"^[0-9a-f]{40}$")

def require(ok, message):
    if not ok:
        raise ValueError(message)

def read_json(root, path):
    return json.loads((root / path).read_text(encoding="utf-8"))

def validate(root):
    root = Path(root)
    manifest = read_json(root, BASE + "skill-registry.json")
    require(manifest["schemaVersion"] == 1 and manifest["package"] == "ERP-FRAMEWORK-360", "unexpected manifest")
    require(SHA.fullmatch(manifest["baseGovernanceSha"]), "invalid source SHA")
    require(manifest["releaseAcceptance"] == "NOT_TESTED", "manifest must not certify acceptance")
    require(manifest["referencePack"] == BASE + "REFERENCE-AND-ACCEPTANCE.md", "unexpected reference pack")
    require(manifest["sourceRegister"] == BASE + "FRAMEWORK-SOURCES.json", "unexpected source register")
    require(manifest["featureSeed"] == BASE + "FEATURE-CONTRACT-SEED.json", "unexpected seed")
    for key in ("referencePack", "sourceRegister", "featureSeed"):
        require((root / manifest[key]).is_file(), "missing " + key)
    roles = manifest["roles"]
    require(len(roles) == len(EXPECTED), "expected ten roles")
    require(len({r["id"] for r in roles}) == len(roles), "duplicate role")
    require(len({r["path"] for r in roles}) == len(roles), "duplicate skill path")
    require({r["id"]: r["name"] for r in roles} == EXPECTED, "canonical roles differ")
    for role in roles:
        expected = ".agents/skills/" + EXPECTED[role["id"]] + "/SKILL.md"
        require(role["path"] == expected, "incorrect skill path")
        origin = "REUSED_PR55" if role["id"] in REUSED else "NEW_PROJECT_SKILL"
        require(role["origin"] == origin, "incorrect role origin")
        content = (root / expected).read_text(encoding="utf-8")
        parts = content.split("---\n", 2)
        require(len(parts) == 3 and not parts[0].strip(), "missing frontmatter: " + expected)
        meta = parts[1].splitlines()
        require(meta.count("name: " + role["name"]) == 1, "name mismatch: " + expected)
        desc = [s.removeprefix("description: ").strip() for s in meta if s.startswith("description: ")]
        require(len(desc) == 1 and 0 < len(desc[0]) <= 1024, "invalid description: " + expected)
        require(len(parts[2].strip()) > 200, "empty skill: " + expected)
        if role["id"] not in REUSED:
            require(all(s in parts[2] for s in REQUIRED_SECTIONS), "missing workflow section: " + expected)
    agents = (root / "AGENTS.md").read_text(encoding="utf-8")
    require("docs/erp-governance/FRAMEWORK-360.md" in agents and "docs/erp-governance/skill-registry.json" in agents, "missing root skill routing")
    router = (root / (BASE + "FRAMEWORK-360.md")).read_text(encoding="utf-8")
    require(all(name in router for name in EXPECTED.values()), "router omits a role")
    sources = read_json(root, manifest["sourceRegister"])
    require(sources["schemaVersion"] == 1 and len(sources["sources"]) > 0, "missing source register")
    require(len({s["id"] for s in sources["sources"]}) == len(sources["sources"]), "duplicate source ID")
    for item in sources["sources"]:
        require(item["url"].startswith("https://") and item["version"] and item["decision"], "invalid source record")
    seed = read_json(root, manifest["featureSeed"])
    require(seed["schemaVersion"] == 1 and seed["status"] == "STARTER_ONLY_NOT_COMPLETE" and seed["coverageClaim"] is False, "seed falsely claims coverage")
    require(seed["sourceSha"] == manifest["baseGovernanceSha"], "seed source mismatch")
    cases = seed["cases"]
    require(len(cases) >= 10 and len({c["id"] for c in cases}) == len(cases), "missing or duplicate seed cases")
    for case in cases:
        require(case["issue"] in range(50, 57) and case["action"] and case["expected"], "invalid starter contract")
        require(case["skills"] and set(case["skills"]).issubset(EXPECTED), "unknown skill reference")
        require(case["platformEvidence"] == {"web": "NOT_TESTED", "android": "NOT_TESTED"} and case["evidence"] == [], "seed must not mark execution passed")
        require(bool(case["testPointers"]), "missing reuse pointers")
        for pointer in case["testPointers"]:
            require(pointer.startswith(("tests/", "flutter_app/test/", "scripts/")) and ".." not in Path(pointer).parts and (root / pointer).is_file(), "invalid test pointer: " + pointer)
    oracle = seed["pricingOracle"]
    require(oracle["executionStatus"] == "NOT_TESTED" and oracle["currencyScale"] == 2, "oracle scope invalid")
    vals = [oracle[k] for k in ("purchaseDefaultMinor", "saleDefaultMinor", "purchaseQuantity", "purchaseUnitPriceMinor", "saleQuantity", "saleUnitPriceMinor")]
    require(all(type(v) is int and v >= 0 for v in vals), "noninteger/negative oracle input")
    _, _, pq, pp, sq, sp = vals
    require(0 < sq <= pq and pq > 0, "invalid oracle quantities")
    expect = {"purchaseValueMinor": pq * pp, "revenueMinor": sq * sp, "cogsMinor": sq * pp, "remainingQuantity": pq - sq, "remainingValueMinor": (pq - sq) * pp, "grossProfitMinor": sq * (sp - pp)}
    require(oracle["expected"] == expect, "independent arithmetic mismatch")
    return {"result": "PASS_FRAMEWORK_STRUCTURE_ONLY", "canonicalRoles": len(roles), "reusedRoles": len(REUSED), "newRoles": len(roles) - len(REUSED), "starterCases": len(cases), "productTestsExecuted": 0, "releaseAcceptance": "NOT_TESTED"}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    try:
        print(json.dumps(validate(args.root), sort_keys=True))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.exit(1, "Framework structure FAIL: " + str(exc) + "\n")

if __name__ == "__main__":
    main()
