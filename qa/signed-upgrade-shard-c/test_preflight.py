"""Shard C 1199-specific read-only contract tests. Synthetic objects only."""
from __future__ import annotations
import copy
import json
import unittest
from pathlib import Path

from verify_preflight import (
    MANIFEST, ROOT, check_manifest, check_release_json, readiness_blockers,
    classify_package_manager_log, report, EXPECTED_BASELINE, EXPECTED_SIGNER,
)


class ShardC1199PreflightTests(unittest.TestCase):
    def setUp(self):
        self.m = json.loads(MANIFEST.read_text(encoding="utf-8"))

    def fake_release(self):
        b=self.m["historicalBaseline"]
        def asset(e): return {"id":e["id"],"name":e["name"],
                              "size":e.get("sizeBytes",100),"digest":"sha256:"+e["sha256"]}
        return {"tag_name":b["tag"],"prerelease":True,"draft":False,
                "assets":[asset(b["canonicalApkAsset"]),asset(b["aliasApkAsset"]),
                          asset(b["aabIsNotAnApk"])]}

    def test_pinned_1199_version_name_package_and_historical_signer(self):
        check_manifest(self.m)
        self.assertEqual(self.m["historicalBaseline"]["versionName"],"1.0.199")
        self.assertEqual(self.m["historicalBaseline"]["expectedSignerSha256"],EXPECTED_SIGNER)
        self.assertEqual(self.m["historicalBaseline"]["canonicalApkAsset"]["sha256"],EXPECTED_BASELINE)

    def test_versioned_and_generic_apk_aliases_must_have_same_1199_digest(self):
        assets=check_release_json(self.m,self.fake_release())
        self.assertEqual(assets["canonicalApkAsset"]["sha256"],assets["aliasApkAsset"]["sha256"])
        self.assertNotEqual(self.m["historicalBaseline"]["aabIsNotAnApk"]["sha256"],EXPECTED_BASELINE)

    def test_live_release_negative_substituted_alias_is_rejected(self):
        for key in ["canonicalApkAsset","aliasApkAsset"]:
            with self.subTest(key=key):
                bad=self.fake_release()
                for a in bad["assets"]:
                    if a["name"]==self.m["historicalBaseline"][key]["name"]:
                        a["digest"]="sha256:"+"0"*64
                with self.assertRaises(AssertionError):check_release_json(self.m,bad)

    def test_duplicate_aab_cannot_impersonate_apk(self):
        bad=self.fake_release()
        bad["assets"]=[a for a in bad["assets"] if not a["name"].endswith(".apk")]
        with self.assertRaises(AssertionError):check_release_json(self.m,bad)

    def test_real_readiness_is_blocked_and_current_upgrade_is_zero_of_one(self):
        decision=report(self.m)
        self.assertEqual(decision["decision"],"BLOCKED")
        self.assertFalse(decision["signedUpgradeExecuted"])
        self.assertEqual((decision["accepted"],decision["required"]),(0,1))
        for p in ("APPROVED_IMMUTABLE_SOURCE_NOT_PROVIDED",
                  "COMMON_SIGNED_APK_SHA256_NOT_PROVIDED",
                  "COMMON_SIGNED_APK_ARTIFACT_ID_NOT_PROVIDED",
                  "EXPLICIT_EXECUTION_AUTHORIZATION_NOT_PROVEN",
                  "NONREPLACING_ACCOUNTING_FIXTURE_METHOD_NOT_APPROVED"):
            self.assertIn(p,decision["blockers"])

    def test_old_apk_hash_and_same_version_candidate_do_not_pass(self):
        bad=copy.deepcopy(self.m)
        bad["approvedCommonSignedApkSha256"]=EXPECTED_BASELINE
        bad["approvedCandidateVersionCode"]=1199
        blocks=readiness_blockers(bad)
        self.assertIn("OLD_BASELINE_CANNOT_BE_UPGRADE_CANDIDATE",blocks)
        self.assertIn("VERSION_CODE_INCREASE_NOT_PROVEN",blocks)

    def test_package_manager_failure_classifier_is_non_destructive(self):
        test_cases={
            "INSTALL_FAILED_UPDATE_INCOMPATIBLE":"PACKAGE_OR_SIGNING_IDENTITY_CONFLICT",
            "INSTALL_PARSE_FAILED_NO_CERTIFICATES":"APK_SIGNATURE_VALIDATION_FAILED",
            "INSTALL_FAILED_VERSION_DOWNGRADE":"CANDIDATE_VERSION_NOT_INCREASING",
            "INSTALL_FAILED_INVALID_APK":"APK_PARSE_OR_CONTENT_INVALID",
            "INSTALL_FAILED_INSUFFICIENT_STORAGE":"EMULATOR_STORAGE_INSUFFICIENT",
            "INSTALL_FAILED_OLDER_SDK":"SDK_COMPATIBILITY_MISMATCH",
        }
        for code,want in test_cases.items():
            with self.subTest(code=code):
                diag=classify_package_manager_log("Failure ["+code+": synthetic test]")
                self.assertEqual(diag["classification"],want)
                self.assertFalse(diag["destructiveRecoveryAllowed"])
                self.assertEqual(diag["result"],"INSTALLATION_REJECTED")

    def test_unknown_failure_never_invents_root_cause_or_recommends_uninstall(self):
        for log in ["", "Success", "Failure [INSTALL_FAILED_SYNTHETIC_UNKNOWN]"]:
            with self.subTest(raw=log):
                diag=classify_package_manager_log(log)
                self.assertFalse(diag["destructiveRecoveryAllowed"])
                if "UNKNOWN" in log:
                    self.assertEqual(diag["classification"],"UNCLASSIFIED_RETAIN_RAW_EVIDENCE")
                else:
                    self.assertEqual(diag["result"],"NO_VERIFIED_INSTALL_FAILURE_CODE")

    def test_original_harness_still_replaces_baseline_database_before_upgrade(self):
        script=(ROOT/"scripts/verify-android-release-upgrade.sh").read_text(encoding="utf-8")
        replace=script.find('adb shell cp /data/local/tmp/nasqo-pre-upgrade.db "$DB_PATH"')
        install=script.find("adb install -r release-output/NASQO-PRO-ERP.apk")
        self.assertGreaterEqual(replace,0)
        self.assertGreater(install,replace)
        self.assertIn("NONREPLACING_ACCOUNTING_FIXTURE_METHOD_NOT_APPROVED",
                      readiness_blockers(self.m))

    def test_unapproved_mutation_is_never_accepted(self):
        for key in ("uninstall","clearData","databaseReplacement","productionWorkspaceAccess",
                    "newSigning","publication","merge"):
            with self.subTest(key=key):
                bad=copy.deepcopy(self.m)
                bad["safety"][key]=True
                self.assertIn("UNAUTHORIZED_SIDE_EFFECT_RECORDED",readiness_blockers(bad))


if __name__ == "__main__":
    unittest.main()
