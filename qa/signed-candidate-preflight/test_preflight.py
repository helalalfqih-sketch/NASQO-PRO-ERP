"""Source-bound, read-only signed candidate preparation. NO signing or publication."""
import json
import re
import unittest
from pathlib import Path

from scripts.release_gates import EXPECTED_PACKAGE, EXPECTED_CERT_SHA256, validate_workflow_inputs
from runpy import run_path

ROOT = Path(__file__).resolve().parents[2]
HISTORICAL_TAGS = run_path(str(ROOT / "scripts/resolve-upgrade-matrix.py"))["HISTORICAL_TAGS"]
FILE = ROOT / "qa/signed-candidate-preflight/IMMUTABLE-CANDIDATE-MANIFEST-20261212.json"
CODES = [1138, 1141, 1170, 1187, 1199]
SHA256 = re.compile(r"[0-9a-f]{64}")


def read_manifest():
    return json.loads(FILE.read_text(encoding="utf-8"))


def may_sign(m):
    a, c = m["explicitOwnerAuthorization"], m["immutableCandidate"]
    w, g = m["existingSigningWorkflow"], m["nonSigningGates"]
    return all([
        c["approvedReleaseCandidate"] is True,
        bool(re.fullmatch(r"[0-9a-f]{40}", c["ownerApprovedSourceSha"] or "")),
        a["signingApproved"] is True,
        a["authorizedExactSha"] == c["ownerApprovedSourceSha"],
        bool(a["approvalSourceUrl"]),
        a["testOnlyArtifactScopeApproved"] is True,
        a["optionalAabCreationApproved"] is True,
        a["publicationDisabled"] is True,
        a["overwritePreinstalledDatabasesAllowed"] is False,
        w["ownerControlledProtectedWorkflowAuthorizationVerified"] is True,
        w["workflowApprovedForThisSource"] is True,
        g["finalNonSigningApproval"] is True,
        g["integratedCI"]["fullyAccepted"] is True,
        g["unsafeUpgradeHarness"]["correctedNonReplacingBaselineFixtureApproved"] is True
    ])


class TestPreparedCandidate(unittest.TestCase):
    def setUp(self):
        self.m = read_manifest()

    def test_package_and_cert_are_repository_pinned(self):
        c = self.m["immutableCandidate"]
        self.assertEqual(c["applicationPackage"], EXPECTED_PACKAGE)
        self.assertEqual(c["expectedOriginalSigningCertSha256"], EXPECTED_CERT_SHA256)

    def test_five_historical_apks_had_real_prior_binary_audit(self):
        rows = self.m["baselines"]
        self.assertEqual([r["versionCode"] for r in rows], CODES)
        self.assertEqual([r["tag"] for r in rows], HISTORICAL_TAGS)
        self.assertEqual(len({r["assetId"] for r in rows}), 5)
        self.assertEqual(len({r["sha256"] for r in rows}), 5)
        for row in rows:
            self.assertTrue(SHA256.fullmatch(row["sha256"]))
            self.assertEqual(row["packageId"], EXPECTED_PACKAGE)
            self.assertEqual(row["expectedSignerSha256"], EXPECTED_CERT_SHA256)
            self.assertTrue(row["identityEvidenceVerifiedHistorical"])
            self.assertFalse(row["currentSignedUpgradeAccepted"])
        h = self.m["historicalBaselineAudit"]
        self.assertEqual((h["runId"],h["artifactId"]),(49000133317,16627651583))

    def test_immutable_final_candidate_is_not_owner_approved(self):
        c = self.m["immutableCandidate"]
        self.assertIsNone(c["ownerApprovedSourceSha"])
        self.assertIsNone(c["currentSignedApkArtifactId"])
        self.assertIsNone(c["currentSignedApkSha256"])
        self.assertIsNone(c["signerFromCurrentApk"])
        self.assertEqual(c["signedArtifactCount"],0)
        self.assertFalse(c["sourceToApkProvenanceVerified"])

    def test_release_version_must_be_greater_than_1199(self):
        v = self.m["versionProgression"]
        self.assertEqual(v["minimumStrictlyIncreasingVersionCode"],1200)
        self.assertIsNone(v["actualCandidateVersionCode"])
        self.assertIn("version: 1.0.0+1",(ROOT/"flutter_app/pubspec.yaml").read_text())
        self.assertIn("1000 + GITHUB_RUN_NUMBER",v["protectedWorkflowVersionCodeFormula"])

    def test_protected_signing_workflow_exists_but_is_not_approved_for_dispatch(self):
        wf=(ROOT/".github/workflows/flutter-hybrid-preview.yml").read_text()
        for token in ["signed_candidate:", "signed-upgrade-gate:",
                      "reject-legacy-publication:", "name: nasqo-signed-preview"]:
            self.assertIn(token,wf)
        self.assertIn("CODE=$((1000 + GITHUB_RUN_NUMBER))",wf)
        w=self.m["existingSigningWorkflow"]
        self.assertFalse(w["ownerControlledProtectedWorkflowAuthorizationVerified"])
        self.assertFalse(w["dispatched"])

    def test_current_workflow_mandates_aab_with_signed_apk(self):
        with self.assertRaises(AssertionError):
            validate_workflow_inputs(True,False,True)
        with self.assertRaises(AssertionError):
            validate_workflow_inputs(True,True,False)
        self.assertEqual(validate_workflow_inputs(True,True,True),36)
        self.assertFalse(self.m["explicitOwnerAuthorization"]["optionalAabCreationApproved"])

    def test_existing_upgrade_fixture_overwrites_baseline_sqlite(self):
        body=(ROOT/"scripts/verify-android-release-upgrade.sh").read_text()
        self.assertIn("adb shell cp /data/local/tmp/nasqo-pre-upgrade.db",body)
        self.assertIn("adb shell rm -f",body)
        h=self.m["nonSigningGates"]["unsafeUpgradeHarness"]
        self.assertTrue(h["conflictsWithNoDbReplacementRequirement"])
        self.assertFalse(h["correctedNonReplacingBaselineFixtureApproved"])

    def test_one_artifact_bound_to_all_five_not_invented(self):
        h=self.m["fiveBaselineExecutionHandoff"]
        self.assertEqual(h["requiredBaselines"],CODES)
        self.assertEqual(h["shardA"]["versions"]+h["shardB"]["versions"]+h["shardC"]["versions"],CODES)
        self.assertIsNone(h["sharedArtifactId"])
        self.assertIsNone(h["sharedSignedApkSha256"])
        self.assertEqual(h["acceptedResults"],0)

    def test_signing_remains_blocked_even_if_one_flag_changed(self):
        self.assertFalse(may_sign(self.m))
        for name in ["signed","sha","artifact"]:
            m=json.loads(json.dumps(self.m))
            if name=="signed": m["explicitOwnerAuthorization"]["signingApproved"]=True
            if name=="sha": m["immutableCandidate"]["ownerApprovedSourceSha"]="a"*40
            if name=="artifact": m["immutableCandidate"]["currentSignedApkSha256"]="b"*64
            with self.subTest(name=name):
                self.assertFalse(may_sign(m))

    def test_publication_and_production_writes_are_prohibited(self):
        a=self.m["explicitOwnerAuthorization"]
        self.assertTrue(a["publicationDisabled"])
        self.assertFalse(a["signedWorkflowExecutionAllowed"])
        self.assertFalse(a["overwritePreinstalledDatabasesAllowed"])
        self.assertFalse(any(self.m["writes"].values()))
        self.assertEqual(self.m["productionDecision"],"NO_GO")
        self.assertEqual(self.m["eligibility"]["status"],"BLOCKED")
        self.assertIs(self.m["eligibility"]["eligible"],False)


if __name__=="__main__":
    unittest.main()
