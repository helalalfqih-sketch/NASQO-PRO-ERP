"""Source-only negative controls: synthetic tool output, NEVER a signed APK acceptance."""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = Path(__file__).with_name("verify_current_signed_apk.py")
spec = importlib.util.spec_from_file_location("gate05_06_candidate_check", SRC)
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

TRUSTED_CERT = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"
SOURCE = "7bbc553463d089e9a20841448ead077b9b8c2f5a"
DIGEST = "a" * 64
BADGING = ("package: name='com.indexesstore.nasqo_pro_erp' "
           "versionCode='1200' versionName='1.0.200'\n")
SIGNER = ("Verifies\nVerified using v1 scheme (JAR signing): false\n"
          "Verified using v2 scheme (APK Signature Scheme v2): true\n"
          "Signer #1 certificate SHA-256 digest: " + TRUSTED_CERT + "\n")


def synthetic_owner_manifest():
    return {
        "approvedForReadOnlyIdentityVerification": True,
        "candidateSourceSha": SOURCE,
        "package": v.EXPECTED_PACKAGE,
        "requiredBaselineVersionCodes": list(v.BASELINES),
        "candidateApkSha256": DIGEST,
        "signedBuildRunId": 9999999,
        "signedArtifactId": 8888888,
        "approvedBy": "TEST-FIXTURE-NOT-RELEASE-OWNER",
        "approvalUrl": "https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/0",
        "signedArtifactName": "synthetic-never-signed",
    }


class TestHistoricalContractAndRejection(unittest.TestCase):
    def test_expected_certificate_pinned_to_authoritative_source(self):
        self.assertEqual(v.EXPECTED_CERT_SHA256, TRUSTED_CERT)
        self.assertEqual(v.EXPECTED_PACKAGE, "com.indexesstore.nasqo_pro_erp")
        self.assertEqual(v.BASELINES, (1138, 1141, 1170, 1187, 1199))

    def test_version_code_must_exceed_every_baseline(self):
        for code in (0, 1138, 1141, 1170, 1187, 1199):
            with self.subTest(code=code), self.assertRaises(AssertionError):
                v.verify_version(code)
        self.assertEqual(v.verify_version(1200), 1200)
        self.assertEqual(v.verify_version(1264), 1264)

    def test_valid_synthetic_tool_output_parses_but_is_not_artifact_proof(self):
        candidate = v.validate_candidate_apk_identity(
            cert_output=SIGNER,
            badging_output=BADGING,
            actual_sha256=DIGEST,
            expected_sha256=DIGEST,
            expected_cert_sha256=TRUSTED_CERT,
            expected_package=v.EXPECTED_PACKAGE,
        )
        self.assertEqual(candidate["versionCode"], 1200)
        self.assertEqual(candidate["certSha256"], TRUSTED_CERT)
        self.assertEqual(v.signer_count(SIGNER), 1)

    def test_wrong_package_is_rejected(self):
        with self.assertRaises(AssertionError):
            v.validate_candidate_apk_identity(
                SIGNER, BADGING.replace(v.EXPECTED_PACKAGE, "com.untrusted.example"),
                DIGEST, DIGEST
            )

    def test_unapproved_signer_is_rejected(self):
        with self.assertRaises(AssertionError):
            v.validate_candidate_apk_identity(
                SIGNER.replace(TRUSTED_CERT, "b"*64), BADGING, DIGEST, DIGEST
            )

    def test_multiple_signers_are_rejected(self):
        with self.assertRaises(AssertionError):
            v.signer_count(SIGNER + "Signer #2 certificate SHA-256 digest: " + TRUSTED_CERT + "\n")
        with self.assertRaises(AssertionError):
            v.validate_candidate_apk_identity(
                SIGNER + "Signer #2 certificate SHA-256 digest: " + TRUSTED_CERT + "\n",
                BADGING, DIGEST, DIGEST
            )

    def test_malformed_certificate_digest_is_rejected_before_normalization(self):
        invalid = SIGNER.replace(TRUSTED_CERT, "not-a-real-digest")
        with self.assertRaises(AssertionError):
            v.validate_candidate_apk_identity(invalid, BADGING, DIGEST, DIGEST)

    def test_apk_digest_mismatch_is_rejected(self):
        with self.assertRaises(AssertionError):
            v.validate_candidate_apk_identity(SIGNER, BADGING, DIGEST, "b"*64)

    def test_approval_is_required_and_bound_to_exact_source(self):
        manifest = synthetic_owner_manifest()
        self.assertEqual(v.approval_contract(manifest, SOURCE)["candidateSourceSha"], SOURCE)
        for modification in [
            {"approvedForReadOnlyIdentityVerification": False},
            {"candidateSourceSha": "f"*40},
            {"candidateApkSha256": None},
            {"package": "com.other.app"},
            {"requiredBaselineVersionCodes": [1138,1199]},
            {"signedBuildRunId": None},
            {"signedArtifactId": 0},
            {"approvalUrl": "https://untrusted.example/approval"},
            {"approvedBy": ""},
        ]:
            with self.subTest(modification=modification):
                record = dict(manifest, **modification)
                with self.assertRaises(ValueError):
                    v.approval_contract(record, SOURCE)

    def test_missing_signed_apk_fails_closed_without_raw_tool_outputs(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td)
            approval = base / "approval.json"
            approval.write_text(json.dumps(synthetic_owner_manifest()))
            out = base / "out"
            r = subprocess.run(
                [sys.executable, str(SRC), "--apk", str(base / "NOT_SUPPLIED.apk"),
                 "--approval", str(approval), "--source-sha", SOURCE,
                 "--output-dir", str(out)],
                capture_output=True, text=True
            )
            self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
            self.assertIn("NOT_ACCEPTED", r.stderr)
            self.assertFalse((out/"RAW-AAPT-BADGING.txt").exists())
            self.assertFalse((out/"RAW-APKSIGNER-VERIFY.txt").exists())

    def test_missing_approval_fails_closed(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td)
            r = subprocess.run(
                [sys.executable, str(SRC), "--apk", str(base/"whatever.apk"),
                 "--approval", str(base/"NOT_SUPPLIED.json"),
                 "--source-sha", SOURCE, "--output-dir", str(base/"out")],
                capture_output=True, text=True
            )
            self.assertEqual(r.returncode, 2)
            self.assertIn("approval manifest is unavailable", r.stderr)


if __name__ == "__main__":
    unittest.main()
