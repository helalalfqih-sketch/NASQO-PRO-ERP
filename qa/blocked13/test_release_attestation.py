"""Negative controls for previously audited public release APK metadata, no signing."""
import copy
import json
import os
import unittest
from pathlib import Path
from zipfile import ZipFile

from qa.blocked13.verify_release_attestation import CODES, verify, verify_signer, APK_AUDIT_ZIP_SHA256


class HistoricalApkEvidenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.preflight = json.loads(Path(os.environ["BASELINES_PREFLIGHT"]).read_text())
        cls.verified = json.loads(Path(os.environ["BASELINES_VERIFIED"]).read_text())
        cls.releases = json.loads(Path(os.environ["RELEASES_SNAPSHOT"]).read_text())
        cls.audit = Path(os.environ["BASELINE_AUDIT_ZIP"]).read_bytes()

    def check(self, *, preflight=None, verified=None, releases=None, audit=None):
        return verify(
            self.preflight if preflight is None else preflight,
            self.verified if verified is None else verified,
            self.audit if audit is None else audit,
            self.releases if releases is None else releases,
        )

    def test_complete_historical_evidence_passes_without_current_release(self):
        d = self.check()
        self.assertEqual(d["historicalVerifiedCount"], 5)
        self.assertEqual(d["verifiedAuditFilesCount"], 13)
        self.assertEqual(tuple(x["versionCode"] for x in d["historicalBaselines"]), CODES)
        self.assertEqual(sum(len(x["verifiedAliases"]) for x in d["historicalBaselines"]), 2)
        self.assertEqual(d["releaseTagAliasesVerified"], 2)
        self.assertEqual(sum(len(x["releaseTagAliases"]) for x in d["historicalBaselines"]), 2)
        self.assertFalse(d["currentSignedUpgradeAccepted"])
        self.assertFalse(d["publicationAuthorized"])

    def test_corrupt_zip_does_not_pass(self):
        with self.assertRaisesRegex(AssertionError, "ZIP SHA-256 mismatch"):
            self.check(audit=self.audit + b"x")

    def test_missing_historical_release_is_rejected(self):
        d = copy.deepcopy(self.releases)
        d.pop()
        with self.assertRaisesRegex(AssertionError, "Incomplete live GitHub Releases"):
            self.check(releases=d)

    def test_missing_baseline_metadata_is_rejected(self):
        d = copy.deepcopy(self.preflight)
        d["baselines"].pop()
        with self.assertRaisesRegex(AssertionError, "Incomplete baseline matrix"):
            self.check(preflight=d)

    def test_duplicate_baseline_code_is_rejected(self):
        d = copy.deepcopy(self.verified)
        d["verifiedBaselines"][1]["versionCode"] = 1138
        with self.assertRaisesRegex(AssertionError, "Duplicate or missing baseline"):
            self.check(verified=d)

    def test_wrong_released_sha_is_rejected(self):
        d = copy.deepcopy(self.releases)
        asset_id = self.preflight["baselines"][0]["apkAssetId"]
        canonical_apk = next(a for a in d[0]["assets"] if a["id"] == asset_id)
        canonical_apk["digest"] = "sha256:" + "0" * 64
        with self.assertRaisesRegex(AssertionError, "asset ID/name/bytes/digest mismatch"):
            self.check(releases=d)

    def test_alias_with_different_digest_is_rejected(self):
        d = copy.deepcopy(self.releases)
        target = next(x for x in d if x["tag_name"] == "android-preview-v1199")
        alternate = next(x for x in target["assets"] if x["name"] == "NASQO-PRO-ERP.apk")
        alternate["digest"] = "sha256:" + "a" * 64
        with self.assertRaisesRegex(AssertionError, "Inconsistent APK alias"):
            self.check(releases=d)

    def test_preview_alias_missing_is_rejected(self):
        d = copy.deepcopy(self.releases)
        d = [x for x in d if x["tag_name"] != "android-preview-v1141"]
        with self.assertRaisesRegex(AssertionError, "Incomplete live GitHub Releases"):
            self.check(releases=d)

    def test_preview_alias_source_mismatch_is_rejected(self):
        d = copy.deepcopy(self.releases)
        alias = next(x for x in d if x["tag_name"] == "android-preview-v1141")
        alias["target_commitish"] = "1" * 40
        with self.assertRaisesRegex(AssertionError, "Release alias source"):
            self.check(releases=d)

    def test_preview_alias_asset_digest_mismatch_is_rejected(self):
        d = copy.deepcopy(self.releases)
        alias = next(x for x in d if x["tag_name"] == "android-preview-v1138")
        for item in alias["assets"]:
            if item["name"].endswith(".apk"):
                item["digest"] = "sha256:" + "1" * 64
        with self.assertRaisesRegex(AssertionError, "Release alias APK bytes"):
            self.check(releases=d)

    def test_preview_alias_reusing_canonical_asset_id_is_rejected(self):
        d = copy.deepcopy(self.releases)
        alias = next(x for x in d if x["tag_name"] == "android-preview-v1138")
        alias_apk = next(x for x in alias["assets"] if x["name"].endswith(".apk"))
        alias_apk["id"] = self.preflight["baselines"][0]["apkAssetId"]
        with self.assertRaisesRegex(AssertionError, "Release alias asset identity collision"):
            self.check(releases=d)

    def test_wrong_source_commit_is_rejected(self):
        d = copy.deepcopy(self.releases)
        d[0]["target_commitish"] = "f" * 40
        with self.assertRaisesRegex(AssertionError, "Release/source reference mismatch"):
            self.check(releases=d)

    def test_wrong_release_tag_version_is_rejected(self):
        d = copy.deepcopy(self.preflight)
        d["baselines"][0]["tag"] = "android-v1199"
        with self.assertRaisesRegex(AssertionError, "Release tag cannot be mapped"):
            self.check(preflight=d)

    def test_declared_hash_mismatch_is_rejected(self):
        d = copy.deepcopy(self.verified)
        d["verifiedBaselines"][0]["sha256"] = "0" * 64
        with self.assertRaisesRegex(AssertionError, "Baseline APK digest mismatch"):
            self.check(verified=d)

    def test_certificate_pin_mismatch_is_rejected(self):
        d = copy.deepcopy(self.verified)
        d["expectedSignerSha256"] = "b" * 64
        with self.assertRaisesRegex(AssertionError, "release certificate pin"):
            self.check(verified=d)

    def test_unverified_manifest_flag_is_rejected(self):
        d = copy.deepcopy(self.verified)
        d["verifiedBaselines"][0]["aaptVersionCodeMatch"] = False
        with self.assertRaisesRegex(AssertionError, "missing actual APK acceptance"):
            self.check(verified=d)

    def test_production_claim_from_old_approval_is_rejected(self):
        d = copy.deepcopy(self.verified)
        d["currentSignedInPlaceUpgradeTested"] = True
        with self.assertRaisesRegex(AssertionError, "Historical audit cannot claim"):
            self.check(verified=d)

    def test_bad_package_identity_is_rejected(self):
        d = copy.deepcopy(self.preflight)
        d["packageName"] = "com.imposter.release"
        with self.assertRaisesRegex(AssertionError, "Incompatible application identity"):
            self.check(preflight=d)

    def test_signer_parser_rejects_wrong_cert(self):
        with ZipFile(Path(os.environ["BASELINE_AUDIT_ZIP"])) as archive:
            text = archive.read("1199-signer.txt").decode()
        with self.assertRaisesRegex(AssertionError, "Wrong signer"):
            verify_signer(text, "0" * 64)

    def test_signer_parser_rejects_no_valid_v2(self):
        with ZipFile(Path(os.environ["BASELINE_AUDIT_ZIP"])) as archive:
            text = archive.read("1199-signer.txt").decode()
        corrupt = text.replace("Verified using v2 scheme (APK Signature Scheme v2): true",
                               "Verified using v2 scheme (APK Signature Scheme v2): false")
        with self.assertRaisesRegex(AssertionError, "APK v2 signature not verified"):
            verify_signer(corrupt, self.verified["expectedSignerSha256"])

    def test_source_verified_candidate_must_match(self):
        d = copy.deepcopy(self.preflight)
        d["candidateSha"] = "0" * 40
        with self.assertRaisesRegex(AssertionError, "candidate mismatch"):
            self.check(preflight=d)


if __name__ == "__main__":
    unittest.main()
