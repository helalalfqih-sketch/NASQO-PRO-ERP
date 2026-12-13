"""Negative-only Shard A tests. Do not dispatch a signed workflow or use adb."""
import copy
import json
import re
import unittest
from pathlib import Path

from verify_preflight import (
    MANIFEST, ROOT, SOURCE_SHA, WORKFLOW_BLOB, EXPECTED_BASES,
    validate_reference_contract, readiness_blockers, result,
)


class SignedShardAPrerequisiteTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(MANIFEST.read_text(encoding="utf-8"))

    def test_historical_apk_baselines_are_exactly_1138_and_1141(self):
        validate_reference_contract(self.data)
        self.assertEqual(
            [b["versionCode"] for b in self.data["verifiedBaselines"]],
            [1138, 1141],
        )
        self.assertEqual(len(EXPECTED_BASES), 2)

    def test_source_release_workflow_is_unchanged_and_dispatch_is_disabled(self):
        workflow = ROOT / ".github/workflows/flutter-hybrid-preview.yml"
        self.assertTrue(workflow.is_file())
        source = workflow.read_text(encoding="utf-8")
        self.assertIn("  reject-legacy-publication:", source)
        self.assertIn("Legacy publication is disabled", source)
        self.assertIn("  signed-upgrade-gate:", source)
        self.assertIn("  contents: read", source)
        self.assertNotIn("gh release create", source)
        self.assertEqual(self.data["releaseWorkflow"]["sourceSha"], SOURCE_SHA)
        self.assertEqual(self.data["releaseWorkflow"]["gitBlob"], WORKFLOW_BLOB)

    def test_actual_preflight_blocks_without_approved_source_and_signed_bytes(self):
        r = result(self.data)
        self.assertEqual(r["result"], "BLOCKED")
        self.assertEqual(r["signedAcceptance"], {"passed": 0, "required": 2})
        self.assertFalse(r["upgradeExecuted"])
        for required in (
            "APPROVED_IMMUTABLE_SOURCE_MISSING",
            "APPROVED_COMMON_SIGNED_APK_SHA256_MISSING",
            "COMMON_SIGNED_APK_ARTIFACT_ID_MISSING",
            "EXPLICIT_OWNER_EXECUTION_AUTHORIZATION_NOT_VERIFIED",
            "NON_REPLACING_FIXTURE_METHOD_OWNER_APPROVAL_MISSING",
        ):
            self.assertIn(required, r["blockers"])

    def test_prior_historical_signed_apk_cannot_impersonate_current_candidate(self):
        for baseline in self.data["verifiedBaselines"]:
            mock = copy.deepcopy(self.data)
            mock["approvedCommonSignedApkSha256"] = baseline["sha256"]
            self.assertIn("CANDIDATE_MUST_NOT_EQUAL_OLD_APK", readiness_blockers(mock))

    def test_no_unverified_signed_candidate_source_identity(self):
        mock = copy.deepcopy(self.data)
        mock["approvedCandidateSourceSha"] = "a" * 40
        mock["approvedCommonSignedApkSha256"] = "b" * 64
        mock["approvedCommonSignedApkArtifactId"] = 16454581181  # prior signed artifact only
        mock["approvedCommonSignedApkVersionCode"] = 1264
        mock["candidateOutputSourceCommit"] = "b915daee8c60847024c6c44fae27d9bffce4d733"
        mock["verifiedCandidateApkBytes"] = True
        mock["candidateSignerVerified"] = True
        self.assertIn("CANDIDATE_ARTIFACT_SOURCE_BINDING_NOT_VERIFIED",
                      readiness_blockers(mock))
        self.assertIn("EXPLICIT_OWNER_EXECUTION_AUTHORIZATION_NOT_VERIFIED",
                      readiness_blockers(mock))

    def test_unapproved_side_effects_are_rejected(self):
        for key in ("uninstall", "clearData", "replaceExistingDatabase",
                    "productionAccess", "publication", "signedNewApk"):
            with self.subTest(side_effect=key):
                mock = copy.deepcopy(self.data)
                mock["safety"][key] = True
                self.assertIn("UNAUTHORIZED_SIDE_EFFECT_DECLARED",
                              readiness_blockers(mock))

    def test_no_blank_or_mutated_historical_release_hash(self):
        for value in ("0" * 64, "", "sha256:unknown"):
            with self.subTest(digest=value):
                mock = copy.deepcopy(self.data)
                mock["verifiedBaselines"][0]["sha256"] = value
                with self.assertRaises(AssertionError):
                    validate_reference_contract(mock)

    def test_harness_database_replacement_must_be_resolved_before_execution(self):
        # This guard checks the actual recorded existing CI implementation.
        # It does not perform an adb operation or rewrite the database.
        script = (ROOT / "scripts/verify-android-release-upgrade.sh").read_text(encoding="utf-8")
        self.assertIn("adb install -r release-output/NASQO-PRO-ERP.apk", script)
        self.assertIn('adb shell cp /data/local/tmp/nasqo-pre-upgrade.db "$DB_PATH"', script)
        self.assertIn("NON_REPLACING_FIXTURE_METHOD_OWNER_APPROVAL_MISSING",
                      readiness_blockers(self.data))

    def test_only_isolated_synthetic_emulators_and_no_publication(self):
        mock = copy.deepcopy(self.data)
        mock["publicationDisabled"] = False
        mock["useIsolatedSyntheticEmulatorsOnly"] = False
        self.assertIn("PUBLICATION_OR_DEVICE_ISOLATION_POLICY_NOT_SATISFIED",
                      readiness_blockers(mock))

    def test_target_is_not_credited_by_historical_success(self):
        self.assertEqual(self.data["accepted"], "0/2")
        self.assertTrue(all(x["status"] == "NOT_EXECUTED" for x in self.data["results"]))
        self.assertEqual(self.data["historicalAudit"]["run"], 49000133317)
        self.assertIsNone(self.data["approvedCommonSignedApkSha256"])


if __name__ == "__main__":
    unittest.main()
