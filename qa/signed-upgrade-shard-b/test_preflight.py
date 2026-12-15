"""Shard B tests: fail closed without signing, adb installation or DB writes."""
import copy
import json
import os
import unittest
from pathlib import Path
from verify_preflight import (
    MANIFEST, EXPECTED, PKG, CERT, SHA40, SHA64,
    validate_baselines, source_contract_valid, unsafe_db_replacement,
    blockers, result, load,
)

LIVE = Path(os.environ.get("NASQO_SHARD_B_LIVE", "qa-evidence/signed-upgrade-shard-b"))


def live(name):
    return json.loads((LIVE / name).read_text(encoding="utf-8"))


class ShardBPreflightQA(unittest.TestCase):
    def setUp(self):
        self.data = load()

    def test_owned_baselines_exactly_1170_1187_not_shard_a(self):
        validate_baselines(self.data)
        self.assertEqual(set(EXPECTED), {1170, 1187})
        self.assertEqual(self.data["signedUpgradesRequired"], 2)

    def test_read_only_live_published_releases_and_git_refs(self):
        releases = [live("release-1170.json"), live("release-1187.json")]
        refs = {
            "android-preview-v1170": live("git-ref-1170.json"),
            "android-preview-v1187": live("git-ref-1187.json"),
        }
        validate_baselines(self.data, releases=releases, refs=refs)

    def test_1170_is_versioned_only_no_fake_generic_asset(self):
        rows = self.data["historicalBaselines"]
        one = next(x for x in rows if x["versionCode"] == 1170)
        self.assertEqual(one["aliases"], [])
        self.assertEqual(one["canonicalApk"]["name"], "NASQO-PRO-ERP-1.0.170.apk")
        self.assertEqual(one["canonicalApk"]["assetId"], 801512138)

    def test_1187_generic_name_is_same_bytes_distinct_asset(self):
        one = next(x for x in self.data["historicalBaselines"] if x["versionCode"] == 1187)
        alias = one["aliases"][0]
        self.assertNotEqual(alias["assetId"], one["canonicalApk"]["assetId"])
        self.assertEqual(alias["sha256"], one["canonicalApk"]["sha256"])
        self.assertEqual(alias["size"], one["canonicalApk"]["size"])
        self.assertEqual(alias["name"], "NASQO-PRO-ERP.apk")

    def test_missing_baseline_and_wrong_release_source_fail_closed(self):
        bad = copy.deepcopy(self.data)
        bad["historicalBaselines"].pop()
        with self.assertRaisesRegex(AssertionError, "Baseline missing"):
            validate_baselines(bad)
        bad = copy.deepcopy(self.data)
        bad["historicalBaselines"][0]["sourceSha"] = "0" * 40
        with self.assertRaisesRegex(AssertionError, "provenance"):
            validate_baselines(bad)

    def test_wrong_sha_size_asset_and_version_fail_closed(self):
        for field, wrong in (("sha256", "0" * 64), ("size", 4),
                             ("assetId", 99999999), ("name", "fake.apk")):
            bad = copy.deepcopy(self.data)
            bad["historicalBaselines"][1]["canonicalApk"][field] = wrong
            with self.subTest(field=field), self.assertRaises(AssertionError):
                validate_baselines(bad)
        bad = copy.deepcopy(self.data)
        bad["historicalBaselines"][0]["tag"] = "android-preview-v1187"
        with self.assertRaises(AssertionError):
            validate_baselines(bad)

    def test_workflow_is_original_read_only_and_gate_present(self):
        source_contract_valid()
        self.assertEqual(self.data["originalReleaseContract"]["expectedReleaseWorkflowBlobSha"],
                         "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7")
        self.assertEqual(self.data["originalReleaseContract"]["historicAuditRun"], 49000133317)

    def test_original_installed_baseline_verifier_replaces_database_and_blocks(self):
        self.assertTrue(unsafe_db_replacement())
        self.assertIn("UNSAFE_DB_REPLACEMENT_TEST_HARNESS", blockers(self.data))
        self.assertFalse(self.data["environment"]["userOrProductionDatabaseAllowed"])

    def test_signed_candidate_approval_source_and_common_bytes_missing(self):
        c = self.data["candidate"]
        self.assertIsNone(c["approvedImmutableSourceSha"])
        self.assertIsNone(c["commonSignedApkSha256"])
        self.assertIsNone(c["commonSignedApkArtifactId"])
        self.assertIsNone(c["explicitOwnerApprovalReference"])
        self.assertFalse(c["signingAuthorized"])
        self.assertFalse(c["sameApprovedApkAsOtherShards"])
        self.assertIn("NO_SEPARATE_EXPLICIT_OWNER_AUTHORIZATION", blockers(self.data))

    def test_invented_approval_without_verified_binary_still_blocks(self):
        bad = copy.deepcopy(self.data)
        c = bad["candidate"]
        c["approvedImmutableSourceSha"] = bad["candidate"]["unapprovedDraftPR30Sha"]
        c["signingAuthorized"] = True
        c["explicitOwnerApprovalReference"] = "hypothetical-only"
        self.assertIn("NO_VERIFIED_COMMON_SIGNED_APK", blockers(bad))
        self.assertIn("UNSAFE_DB_REPLACEMENT_TEST_HARNESS", blockers(bad))
        self.assertIn("NO_CONFIRMED_SINGLE_COMMON_MATRIX_OWNER", blockers(bad))

    def test_signer_monotonic_version_and_publication_guards(self):
        c = self.data["candidate"]
        c["signedApkVersionCode"] = 1188
        self.assertIn("NO_CURRENT_MONOTONIC_SIGNED_VERSION", blockers(self.data))
        c["signedApkVersionCode"] = 1205
        self.assertNotIn("NO_CURRENT_MONOTONIC_SIGNED_VERSION", blockers(self.data))
        c["signedApkSignerSha256"] = "0" * 64
        self.assertIn("NO_CURRENT_SIGNER_VERIFICATION", blockers(self.data))
        c["signedApkSignerSha256"] = CERT
        self.assertNotIn("NO_CURRENT_SIGNER_VERIFICATION", blockers(self.data))
        self.data["environment"]["publicationEnabled"] = True
        self.assertIn("PUBLICATION_MUST_BE_DISABLED", blockers(self.data))

    def test_current_two_signed_upgrades_are_not_invented(self):
        d = result(load())
        self.assertEqual(d["accepted"], 0)
        self.assertEqual(d["required"], 2)
        self.assertEqual(d["signedMatrix"], "BLOCKED")
        self.assertEqual(d["decision"], "NO_GO")
        bad = copy.deepcopy(self.data)
        bad["signedUpgradesAccepted"] = 2
        with self.assertRaisesRegex(AssertionError, "False current"):
            result(bad)
        bad = copy.deepcopy(self.data)
        bad["historicalBaselines"][1]["currentSignedInPlaceUpgrade"] = "PASS"
        with self.assertRaisesRegex(AssertionError, "False current"):
            result(bad)

    def test_live_draft_candidate_and_shard_a_nonoverlap(self):
        pr20, pr30, pr40 = [live(x) for x in ("pr20.json", "pr30.json", "pr40.json")]
        self.assertTrue(pr20["draft"])
        self.assertTrue(pr30["draft"])
        self.assertEqual(pr20["head"]["sha"], self.data["candidate"]["unapprovedDraftPR20Sha"])
        self.assertEqual(pr30["head"]["sha"], self.data["candidate"]["unapprovedDraftPR30Sha"])
        self.assertTrue(pr40["draft"])
        self.assertIn("Shard A", pr40["title"])
        self.assertEqual(self.data["originalReleaseContract"]["otherShardOwnerPR"], 40)

    def test_historical_apk_archive_exists_without_rerunning_download(self):
        run = live("historical-run.json")
        artifacts = live("historical-artifacts.json")
        self.assertEqual(run["id"], 49000133317)
        self.assertEqual(run["conclusion"], "success")
        exact = [a for a in artifacts["artifacts"] if a["id"] == 16627651583]
        self.assertEqual(len(exact), 1)
        self.assertFalse(exact[0]["expired"])
        self.assertTrue(self.data["noSigningWorkflowDispatched"])
        self.assertTrue(self.data["noProductionDataTouched"])


    def test_both_current_result_files_are_individually_blocked_and_hash_bound(self):
        for row in self.data["historicalBaselines"]:
            code = row["versionCode"]
            path = MANIFEST.with_name("BASELINE-%d-RESULT-20261212.json" % code)
            self.assertTrue(path.exists())
            result_row = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(result_row["baselineVersionCode"], code)
            self.assertEqual(result_row["baselineTag"], row["tag"])
            self.assertEqual(result_row["verifiedBaselineApkSha256"],
                             row["canonicalApk"]["sha256"])
            self.assertEqual(result_row["originalSignerSha256"], CERT)
            self.assertIsNone(result_row["candidateSourceSha"])
            self.assertIsNone(result_row["commonSignedApkSha256"])
            self.assertIsNone(result_row["ownerSigningAuthorizationReference"])
            self.assertFalse(result_row["currentSignedInstallation"]["attempted"])
            self.assertEqual(result_row["currentSignedInstallation"]["result"], "BLOCKED")
            self.assertFalse(result_row["syntheticFixture"]["prohibitedSqliteReplacementUsed"])
            self.assertFalse(result_row["syntheticFixture"]["supportedFixtureCreated"])
            self.assertTrue(all(v is None for v in result_row["before"].values()))
            self.assertTrue(all(v is None for v in result_row["after"].values()))
            self.assertTrue(all(v is None for v in result_row["evidence"].values()
                                if not isinstance(v, str)))
            self.assertFalse(result_row["permanentClosureProposed"])


if __name__ == "__main__":
    unittest.main()
