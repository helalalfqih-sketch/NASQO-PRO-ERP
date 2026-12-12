import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from review import inspect, assert_manifest, bench, digest

EVIDENCE=Path(os.environ.get("NASQO_PROFILE_EVIDENCE","qa-run-artifacts/evidence"))
APK=Path(os.environ.get("NASQO_PROFILE_APK","qa-run-artifacts/apk/app-profile.apk"))
ACCESS=json.loads(Path(__file__).with_name("device-access.json").read_text())

class PhysicalProfileIndependentReviewTests(unittest.TestCase):
    def result(self):
        return inspect(EVIDENCE,APK,ACCESS)

    def test_apk_identity_sha256_and_arm64_profile_provenance(self):
        r=self.result()
        self.assertEqual(r["profileApkSha256"],"111e7158af4213d6b3cb4a7e4e838e6416c30c58ab113c20b29a8822d8ab9b73")
        self.assertEqual(r["profileApkBytes"],36923806)
        self.assertFalse(r["sourceApprovedByOwner"])

    def test_raw_evidence_internal_22_sha256(self):
        self.assertEqual(assert_manifest(EVIDENCE),22)

    def test_10000_record_exact_json_hash(self):
        self.assertEqual(bench(EVIDENCE,10000,"legacy")["sha256"],bench(EVIDENCE,10000,"bounded")["sha256"])

    def test_50000_record_exact_json_hash(self):
        self.assertEqual(bench(EVIDENCE,50000,"legacy")["sha256"],bench(EVIDENCE,50000,"bounded")["sha256"])

    def test_100000_record_exact_json_hash(self):
        self.assertEqual(bench(EVIDENCE,100000,"legacy")["sha256"],bench(EVIDENCE,100000,"bounded")["sha256"])

    def test_host_rss_lower_all_sizes_but_not_phone_evidence(self):
        rows=self.result()["hostBenchmarks"]["samples"]
        self.assertEqual(len(rows),3)
        self.assertTrue(all(a["rssReductionPercent"]>0 for a in rows))
        self.assertEqual(self.result()["physicalSamples"],0)

    def test_serialization_latency_regresses_all_samples(self):
        rows=self.result()["hostBenchmarks"]["samples"]
        self.assertTrue(all(a["serializationIncreasePercent"]>0 for a in rows))

    def test_no_fake_signoff_without_physical_profile(self):
        r=self.result()
        self.assertEqual(r["decision"],"NOT_ACCEPTED")
        self.assertEqual(r["independentAcceptance"],"NOT_GRANTED")
        self.assertFalse(r["permanentClosed"])
        self.assertEqual(len(r["scenarios"]),8)
        self.assertTrue(all(s=="NOT_MEASURED" for s in r["scenarios"].values()))

    def test_fake_device_claim_does_not_produce_pass(self):
        fake=dict(ACCESS,stagedProfileApk=True,buildInstanceAvailable=True,verifiedIsolatedSyntheticDeviceSession=True)
        r=inspect(EVIDENCE,APK,fake)
        self.assertEqual(r["decision"],"NOT_ACCEPTED")
        self.assertFalse(r["permanentClosed"])

    def test_corrupted_evidence_checksum_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for f in EVIDENCE.iterdir():
                if f.is_file():shutil.copy2(f,root/f.name)
            (root/"bounded-10000.json").write_text('{"mode":"bounded","sha256":"FAKE"}')
            with self.assertRaisesRegex(AssertionError,"EVIDENCE_SHA256_MISMATCH"):
                assert_manifest(root)

    def test_missing_apk_cannot_be_profile_acceptance(self):
        with self.assertRaises(AssertionError):
            inspect(EVIDENCE,Path("/no/such/approved/candidate.apk"),ACCESS)

if __name__=="__main__":unittest.main()
