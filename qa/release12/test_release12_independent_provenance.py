#!/usr/bin/env python3
"""Read-only release-12 evidence provenance verification, not a signed upgrade.

This checks per-identifier and per-baseline *classification* against original
registry and PR24 contract, never asserts current signing/UID/SQLite acceptance.
"""
import copy
import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
M = json.loads((ROOT / "qa/release12/INDEPENDENT-12-IDENTIFIER-DECISION-MATRIX-20261212.json").read_text())
BASE = "7bbc553463d089e9a20841448ead077b9b8c2f5a"
REVIEW_REF = "acc0ad2c63f89044c80e36ab83a7681cc953f24f"
REGISTRY_REF = "2b3ed1c6c7a8fd685e274e93667f3c8b487dc4b5"
REQUIRED = (
    "UPG-001", "UPG-002", "UPG-003", "DATA-001", "DATA-02", "DATA-03",
    "GATE-01", "GATE-02", "GATE-03", "GATE-04", "GATE-05", "GATE-06",
)
BASELINES = (1138, 1141, 1170, 1187, 1199)
HEX64 = re.compile(r"^[0-9a-f]{64}$")

def git_show(ref, path):
    return subprocess.check_output(["git", "show", f"{ref}:{path}"], cwd=ROOT, text=True)

def assert_no_fake_closure(data):
    ids = [row["identifier"] for row in data["individualDecisions"]]
    if set(ids) != set(REQUIRED) or len(ids) != len(REQUIRED):
        raise AssertionError("Missing/duplicate original release identifier")
    if any(row["closureProposed"] or row["registeredClosedByOwner"] or
           row["independentPermanentDecision"] != "NOT_ACCEPTED"
           for row in data["individualDecisions"]):
        raise AssertionError("Unsupported independent permanent closure")
    if data["signedCurrent"]["accepted"] != 0 or data["signedCurrent"]["executed"] != 0:
        raise AssertionError("Current signed upgrade invented")
    if data["source"]["finalApprovedImmutableReleaseCandidateSha"] is not None:
        raise AssertionError("Unverified final owner-approved freeze")

class IndependentRelease12Provenance(unittest.TestCase):
    def test_original_registry_identifiers_and_gates_preserved(self):
        source = git_show(REGISTRY_REF, "docs/audits/DEFECT-REGISTRY.md")
        self.assertEqual(len(M["individualDecisions"]), 12)
        for row in M["individualDecisions"]:
            self.assertIn(row["identifier"], REQUIRED)
            self.assertTrue(re.search(r"^\|\s*" + re.escape(row["identifier"]) + r"\s*\|", source, re.M),
                            row["identifier"])
            self.assertTrue(row["missingMandatoryConditions"])
            self.assertTrue(row["responsibleOwner"])
            self.assertEqual(row["reviewedCandidateSha"], BASE)
            self.assertTrue(row["originalContractArabic"])
        self.assertEqual({row["identifier"] for row in M["individualDecisions"]}, set(REQUIRED))

    def test_release_workflow_exact_blob_and_QA_only_diff(self):
        sha = subprocess.check_output(["git", "rev-parse",
            "HEAD:.github/workflows/flutter-hybrid-preview.yml"], cwd=ROOT, text=True).strip()
        self.assertEqual(sha, M["source"]["currentReleaseWorkflowGitBlobSha"])
        self.assertEqual(sha, "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7")
        self.assertEqual(M["source"]["reviewedProvisionalCandidateSha"], BASE)
        changed = subprocess.check_output(["git", "diff", "--name-only", BASE, "HEAD"],
                                          cwd=ROOT, text=True).splitlines()
        self.assertTrue(changed)
        self.assertTrue(all(name.startswith("qa/release12/") or
            name == ".github/workflows/gpt-release12-evidence-crosswalk.yml"
            for name in changed), changed)

    def test_existing_preflight_exact_release_asset_crosswalk(self):
        source = json.loads(git_show(REVIEW_REF,
            "qa/release-acceptance/CURRENT-RELEASE-PREFLIGHT-20261212.json"))
        self.assertEqual(source["source"]["sha"], BASE)
        self.assertFalse(source["source"]["finalApproved"])
        self.assertEqual(source["historicalManifest"]["expectedSignerSha256"],
                         M["packageIdentity"]["historicalSignerSha256"])
        old = {row["versionCode"]: row for row in source["historicalManifest"]["baselines"]}
        new = {row["versionCode"]: row for row in M["baselines"]}
        self.assertEqual(set(old), set(BASELINES))
        self.assertEqual(set(new), set(BASELINES))
        for version in BASELINES:
            self.assertEqual(new[version]["tag"], old[version]["tag"])
            self.assertEqual(new[version]["assetId"], old[version]["assetId"])
            self.assertEqual(new[version]["apk"], old[version]["apkName"])
            self.assertEqual(new[version]["recordedApkSha256"], old[version]["sha256"])
            self.assertRegex(new[version]["recordedApkSha256"], HEX64)
            self.assertFalse(new[version]["historicalBytesRehashedThisTurn"])
        self.assertEqual(M["liveGitHubReleaseMetadata"]["latestPublishedStable"], "android-v1141")
        self.assertEqual(M["liveGitHubReleaseMetadata"]["latestPublishedPrerelease"], "android-preview-v1199")

    def test_historical_debug_and_signed_run_never_certify_current_upgrade(self):
        self.assertNotEqual(M["historicAndScopedEvidence"]["historicSigned"]["source"], BASE)
        self.assertNotEqual(M["historicAndScopedEvidence"]["debug"]["source"], BASE)
        self.assertEqual(M["historicAndScopedEvidence"]["debug"]["historicTablesPreserved"], 26)
        self.assertEqual(M["historicAndScopedEvidence"]["debug"]["postMigrationTables"], 27)
        self.assertEqual(M["historicAndScopedEvidence"]["debug"]["negativeTests"], 9)
        self.assertEqual(M["signedCurrent"]["accepted"], 0)
        self.assertEqual(M["signedCurrent"]["executed"], 0)
        for row in M["baselines"]:
            self.assertEqual(row["currentCandidateSignedUpgradeResult"], "NOT_EXECUTED")
            for field in ("currentCandidateSignedApkSha256", "currentCandidateUID",
                          "currentCandidateWorkspaceDatabaseIdentity", "currentCanonicalTablesBeforeAfter",
                          "currentBackupRestoreProof", "currentOperationalStartupProof",
                          "currentPostUpgradeTransaction", "currentJournalProof",
                          "currentRestartPersistence"):
                self.assertIsNone(row[field], (row["versionCode"], field))

    def test_original_Gate04_scope_and_owner_dependency_retained(self):
        original = json.loads(git_show(REVIEW_REF,
            "qa/release-acceptance/GATE04-INDEPENDENT-DECISION-20261212.json"))
        self.assertEqual(original["reviewedReleaseWorkflowGitBlobSha"],
                         M["source"]["currentReleaseWorkflowGitBlobSha"])
        self.assertEqual(original["permanentClosureDecision"], "NOT_APPROVED_YET")
        self.assertEqual(M["historicAndScopedEvidence"]["independentGate04"]["pass"], 10)
        self.assertEqual(M["historicAndScopedEvidence"]["independentGate04"]["additionalPreflightPass"], 7)
        row = next(x for x in M["individualDecisions"] if x["identifier"] == "GATE-04")
        self.assertEqual(row["technicalScopeResult"], "INDEPENDENT_TECHNICAL_PASS_ONLY")
        self.assertFalse(row["closureProposed"])
        self.assertEqual(M["dashboard"]["GATE"]["permanentlyClosed"], 0)

    def test_negative_controls_reject_false_approvals_and_missing_rows(self):
        assert_no_fake_closure(M)
        for corrupt in (
            lambda d: d["individualDecisions"].pop(),
            lambda d: d["individualDecisions"][0].update(closureProposed=True),
            lambda d: d["individualDecisions"][9].update(independentPermanentDecision="ACCEPTED"),
            lambda d: d["signedCurrent"].update(accepted=5),
            lambda d: d["source"].update(finalApprovedImmutableReleaseCandidateSha=BASE),
        ):
            bad = copy.deepcopy(M)
            corrupt(bad)
            with self.assertRaises(AssertionError):
                assert_no_fake_closure(bad)

if __name__ == "__main__":
    unittest.main()
