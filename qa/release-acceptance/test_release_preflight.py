"""Independent static release preflight assertions without APK signing.

Checks source-locked historical manifest continuity, exact baseline coverage,
fail-closed release contracts, and the absence of current candidate acceptance.
"""
import copy
import json
import re
import unittest
from pathlib import Path

from scripts.release_gates import (
    EXPECTED_CERT_SHA256, EXPECTED_PACKAGE, REQUIRED_BASELINE_TAGS,
    validate_workflow_inputs,
)
from scripts.release_gate_contract import validate_matrix_contract

PREFLIGHT = Path(__file__).with_name("CURRENT-RELEASE-PREFLIGHT-20261212.json")
MATRIX = Path(__file__).with_name("FINAL-RELEASE-12-CLOSURE-MATRIX-20261212.json")
REQUIRED = {1138, 1141, 1170, 1187, 1199}


class IndependentPreflightTests(unittest.TestCase):
    def setUp(self):
        self.p = json.loads(PREFLIGHT.read_text(encoding="utf-8"))
        self.rows = json.loads(MATRIX.read_text(encoding="utf-8"))

    def test_all_five_historical_apks_source_bound_and_unique(self):
        bl = self.p["historicalManifest"]["baselines"]
        self.assertEqual({e["versionCode"] for e in bl}, REQUIRED)
        self.assertEqual(len(bl), 5)
        self.assertEqual(len({e["tag"] for e in bl}), 5)
        self.assertEqual(len({e["assetId"] for e in bl}), 5)
        self.assertEqual(len({e["sha256"] for e in bl}), 5)
        self.assertEqual({e["tag"] for e in bl}, REQUIRED_BASELINE_TAGS)
        self.assertTrue(all(re.fullmatch("[0-9a-f]{64}", e["sha256"]) for e in bl))
        self.assertTrue(all(e["sourceEvidenceRun"] == 49000133317 for e in bl))
        self.assertEqual(self.p["historicalManifest"]["verifiedFiles"], 5)
        self.assertEqual(self.p["historicalManifest"]["requiredFiles"], 5)

    def test_signing_package_certificate_pins_unmodified(self):
        self.assertEqual(self.p["historicalManifest"]["expectedPackage"], EXPECTED_PACKAGE)
        self.assertEqual(self.p["historicalManifest"]["expectedSignerSha256"], EXPECTED_CERT_SHA256)
        self.assertEqual(self.p["source"]["sha"], self.rows["integratedSourceSha"])

    def test_matrix_resolves_original_required_tags_without_omission(self):
        bl = self.p["historicalManifest"]["baselines"]
        latest = ["android-v1141", "android-preview-v1199"]
        candidate = [{"baseline_tag":e["tag"],"sha256":e["sha256"],"aliases":[],
                      "run_full_acceptance":e["tag"] in latest} for e in bl]
        accepted = validate_matrix_contract(candidate, REQUIRED_BASELINE_TAGS, latest)
        self.assertEqual(len(accepted), 5)
        with self.assertRaisesRegex(AssertionError, "Missing mandatory baseline"):
            validate_matrix_contract(candidate[:-1], REQUIRED_BASELINE_TAGS, latest)

    def test_duplicate_apk_identity_is_rejected(self):
        bl = self.p["historicalManifest"]["baselines"]
        latest = ["android-v1141", "android-preview-v1199"]
        candidate = [{"baseline_tag":e["tag"],"sha256":e["sha256"],"aliases":[],
                      "run_full_acceptance":e["tag"] in latest} for e in bl]
        bad = copy.deepcopy(candidate)
        bad[1]["sha256"] = bad[0]["sha256"]
        with self.assertRaisesRegex(AssertionError, "deduplicated"):
            validate_matrix_contract(bad, REQUIRED_BASELINE_TAGS, latest)

    def test_signed_android_api36_test_flags_are_mandatory(self):
        self.assertEqual(validate_workflow_inputs(True, True, True), 36)
        with self.assertRaises(AssertionError):
            validate_workflow_inputs(True, False, True)
        with self.assertRaises(AssertionError):
            validate_workflow_inputs(True, True, False)

    def test_current_signed_execution_not_fabricated_or_authorized(self):
        cur = self.p["matrix"]
        self.assertEqual(cur["executed"], 0)
        self.assertEqual(cur["signedInPlaceAccepted"], 0)
        self.assertEqual(cur["required"], 5)
        self.assertTrue(all(x["currentSignedInPlaceUpgrade"] == "NOT_EXECUTED"
                            for x in cur["perBaseline"]))
        self.assertFalse(self.p["authorization"]["signingAllowed"])
        self.assertFalse(self.p["authorization"]["publicationAllowed"])
        self.assertFalse(self.p["authorization"]["ownerApprovalReceived"])
        self.assertFalse(self.p["source"]["finalApproved"])
        self.assertFalse(self.p["source"]["immutableFrozen"])

    def test_twelve_original_identifier_rows_never_preclosed(self):
        rows = self.rows["rows"]
        expected = {"UPG-001","UPG-002","UPG-003","DATA-001","DATA-02","DATA-03",
                    "GATE-01","GATE-02","GATE-03","GATE-04","GATE-05","GATE-06"}
        self.assertEqual({r["identifier"] for r in rows}, expected)
        self.assertEqual(len(rows), 12)
        self.assertEqual(self.rows["permanentClosed"], 0)
        self.assertFalse(any(r["permanentClosed"] for r in rows))
        self.assertTrue(all(r["exactRemainingConditions"] for r in rows))


if __name__ == "__main__":
    unittest.main()
