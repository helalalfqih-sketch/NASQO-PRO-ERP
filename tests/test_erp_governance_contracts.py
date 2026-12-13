"""Isolated governance-only tests. No runtime, signing or production data access."""
import copy
import json
import re
import unittest
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "docs" / "erp-governance"
SHA = re.compile(r"^[0-9a-f]{40}$")
REQUIRED = {
 "feature_id", "business_purpose", "canonical_module", "supported_entry_points",
 "authorized_operations", "affected_data", "accounting_effect", "stock_effect",
 "permissions", "supported_platforms", "required_tests", "acceptance_criteria",
 "evidence", "current_status"
}
EXPECTED = {"ITEM-001", "ITEM-002", "PURCHASE-001", "SALES-001",
            "STOCK-001", "ACCOUNT-001", "BACKUP-001", "RESTORE-001",
            "FINANCE-001", "UPGRADE-001"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def contract_validate(lock, registry, platform):
    frozen = lock["primaryReference"]["sha"]
    if not SHA.fullmatch(frozen):
        raise ValueError("source SHA invalid")
    if lock["primaryReference"]["ownerApprovedForProductRelease"]:
        raise ValueError("documentation cannot approve release")
    if lock["releaseDecision"] != "NO_GO":
        raise ValueError("release status falsely accepted")
    if registry["coverageClaim"] or registry["fullSystemFeatureInventoryComplete"]:
        raise ValueError("partial inventory falsely presented as complete")
    ids = [x["feature_id"] for x in registry["features"]]
    if len(ids) != len(set(ids)) or set(ids) != EXPECTED:
        raise ValueError("duplicate/missing/replaced feature IDs")
    if registry["recordCount"] != len(ids):
        raise ValueError("incorrect count")
    for row in registry["features"]:
        if not REQUIRED <= set(row):
            raise ValueError("incomplete feature contract")
        if row["evidence"] or row["current_status"] != "NOT_TESTED_BY_FRAMEWORK_BRANCH":
            raise ValueError("fabricated execution evidence")
        if not row["business_purpose"] or not row["required_tests"]:
            raise ValueError("missing purpose or test specification")
        for target in ("web", "android"):
            if row["supported_platforms"][target]["status"] != "UNVERIFIED_AT_PINNED_SHA":
                raise ValueError("false platform acceptance")
        if row["feature_id"] in ("ITEM-001", "ITEM-002", "ACCOUNT-001"):
            if row["accounting_effect"] != "NONE" or row["stock_effect"] != "NONE":
                raise ValueError("master or selector wrongly posts")
    suggestions = registry["unregisteredProposal"]
    if len(suggestions) != 1 or suggestions[0]["status"] != "PENDING_OWNER_REGISTRY_APPROVAL":
        raise ValueError("unapproved proposed identifier")
    if platform["frozenApplicationSha"] != frozen or platform["fullCoverageClaim"]:
        raise ValueError("cross-SHA or coverage mismatch")
    if len(platform["rows"]) != len(ids) * 2:
        raise ValueError("platform coverage not two per feature")
    for row in platform["rows"]:
        if row["caseId"] not in EXPECTED or row["platform"] not in ("WEB_SERVER", "ANDROID_NATIVE_HYBRID"):
            raise ValueError("invalid platform or feature")
        if row["result"] != "NOT_EXECUTED_BY_FRAMEWORK_BRANCH" or row["independentAcceptance"]:
            raise ValueError("invented platform PASS")
    if {(r["caseId"], r["platform"]) for r in platform["rows"]} != {
        (ident, plat) for ident in EXPECTED for plat in ("WEB_SERVER", "ANDROID_NATIVE_HYBRID")
    }:
        raise ValueError("duplicate or missing platform pair")
    return True


class FrameworkContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lock = read(BASE / "SOURCE-LOCK.json")
        cls.registry = read(BASE / "FEATURE-REGISTRY.json")
        cls.platform = read(BASE / "CROSS-PLATFORM-ACCEPTANCE-MATRIX.json")
        cls.seed = read(BASE / "FEATURE-CONTRACT-SEED.json")
        cls.roles = read(BASE / "skill-registry.json")["roles"]

    def test_01_canonical_contracts_validate(self):
        self.assertTrue(contract_validate(self.lock, self.registry, self.platform))

    def test_02_frozen_sha_matches_verified_authorized_governance_base(self):
        self.assertEqual(self.lock["primaryReference"]["sha"], "c3ff7bc71eadd335ff47048745d1e2c2b4549046")
        self.assertEqual(self.lock["frameworkContributions"]["pr58"]["status"], "DRAFT_ALTERNATE_UNMERGED")

    def test_03_preserves_ten_canonical_skills(self):
        self.assertEqual(len(self.roles), 10)
        self.assertEqual(len({r["id"] for r in self.roles}), 10)
        self.assertEqual(len({r["path"] for r in self.roles}), 10)
        for r in self.roles:
            self.assertTrue((ROOT / r["path"]).is_file())
        self.assertEqual(set(r["id"] for r in self.roles),
            {"ERP-DOMAIN","ACCOUNTING","INVENTORY","INVOICE","UX","DATABASE","LEGACY","FULL-QA","RUNTIME","RELEASE"})

    def test_04_feature_ids_match_existing_seed_without_renaming(self):
        self.assertEqual({x["id"] for x in self.seed["cases"]}, EXPECTED)
        self.assertEqual({x["feature_id"] for x in self.registry["features"]}, EXPECTED)
        self.assertIs(self.seed["coverageClaim"], False)

    def test_05_all_10_features_have_2_distinct_platform_specs(self):
        self.assertEqual(len(self.platform["rows"]), 20)
        self.assertTrue(all(not x["independentAcceptance"] for x in self.platform["rows"]))

    def test_06_reference_docs_reuse_existing_governance_directory(self):
        for n in ("DOMAIN-MODEL.md", "ACCOUNTING-CONTRACT.md", "INVENTORY-CONTRACT.md", "DOCUMENT-LIFECYCLE.md"):
            self.assertGreater((BASE / n).stat().st_size, 500)
        self.assertFalse((ROOT / "docs/erp-contracts").exists())

    def test_07_owner_accounting_illustrative_oracle_22_sold(self):
        buy, sale = Decimal("2400"), Decimal("3200")
        purchased, sold = 100, 22
        self.assertEqual(buy*purchased, Decimal("240000"))
        self.assertEqual(sale*sold, Decimal("70400"))
        self.assertEqual(buy*sold, Decimal("52800"))
        self.assertEqual(purchased-sold, 78)
        self.assertEqual(buy*(purchased-sold), Decimal("187200"))
        self.assertEqual((sale-buy)*sold, Decimal("17600"))

    def test_08_original_framework_oracle_10_sold_not_overwritten(self):
        s = self.seed["pricingOracle"]
        self.assertEqual(s["executionStatus"], "NOT_TESTED")
        self.assertEqual(s["expected"]["cogsMinor"], 2400000)
        self.assertEqual(s["expected"]["remainingQuantity"], 90)
        self.assertEqual(s["expected"]["grossProfitMinor"], 800000)

    def test_09_source_mismatch_fail_closed(self):
        m = copy.deepcopy(self.lock)
        m["primaryReference"]["sha"] = "invalid"
        with self.assertRaises(ValueError):
            contract_validate(m,self.registry,self.platform)

    def test_10_false_approval_rejected(self):
        m = copy.deepcopy(self.lock)
        m["primaryReference"]["ownerApprovedForProductRelease"]=True
        with self.assertRaises(ValueError):
            contract_validate(m,self.registry,self.platform)

    def test_11_duplicate_feature_rejected(self):
        x = copy.deepcopy(self.registry)
        x["features"][1]["feature_id"] = x["features"][0]["feature_id"]
        with self.assertRaises(ValueError):
            contract_validate(self.lock,x,self.platform)

    def test_12_fake_financial_posting_on_card_rejected(self):
        x = copy.deepcopy(self.registry)
        x["features"][0]["stock_effect"]="AUTHORITATIVE_RECEIPT"
        with self.assertRaises(ValueError):
            contract_validate(self.lock,x,self.platform)

    def test_13_fake_web_pass_rejected(self):
        x = copy.deepcopy(self.registry)
        x["features"][0]["supported_platforms"]["web"]["status"]="PASS"
        with self.assertRaises(ValueError):
            contract_validate(self.lock,x,self.platform)

    def test_14_false_android_acceptance_rejected(self):
        x = copy.deepcopy(self.platform)
        x["rows"][1]["independentAcceptance"]=True
        with self.assertRaises(ValueError):
            contract_validate(self.lock,self.registry,x)

    def test_15_unapproved_feature_id_stays_proposed(self):
        self.assertNotIn("STOCK-002", EXPECTED)
        self.assertEqual(self.registry["unregisteredProposal"][0]["suggestion"], "STOCK-002")

    def test_16_qa_handoff_no_release_or_source_changes(self):
        h=read(ROOT / "qa/erp-framework-360/AUDIT-06-HANDOFF.json")
        self.assertFalse(h["writesToProduction"])
        self.assertFalse(h["signing"])
        self.assertFalse(h["merging"])
        self.assertEqual(h["productTestsExecuted"],0)
        self.assertEqual(h["releaseDecision"],"NO_GO")


if __name__ == "__main__":
    unittest.main()
