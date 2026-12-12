"""Independent, read-only NASQO UPG-001/GATE-01 release identity audit.

Inputs: live GitHub Releases, Git refs, PR source, compare and Actions
metadata captured by an isolated GitHub Actions workflow. Does not download
APK binaries, request secrets, or sign/publish.
"""
import copy
import json
import os
from pathlib import Path
import runpy
import unittest

from scripts.release_gate_contract import baseline_version_code, validate_matrix_contract

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "qa/release-identity/VERIFIED-BASELINE-MANIFEST-20261212.json"
EVIDENCE = Path(os.environ.get("NASQO_IDENTITY_EVIDENCE_DIR",
                               "qa-evidence/release-identity"))
REQUIRED = {1138, 1141, 1170, 1187, 1199}
COMPATIBLE = {
    "scripts/release_gate_contract.py",
    "scripts/resolve-upgrade-matrix.py",
    "scripts/release_gates.py",
    ".github/workflows/flutter-hybrid-preview.yml",
}


def from_capture(name):
    return json.loads((EVIDENCE / name).read_text(encoding="utf-8"))


def by_tag(releases, tag):
    found = [r for r in releases if r.get("tag_name") == tag and not r.get("draft")]
    if len(found) != 1:
        raise AssertionError(f"Missing or duplicate published release {tag!r}")
    return found[0]


def assert_asset_identity(asset, expected_sha, expected_bytes):
    if (not asset or asset.get("digest") != f"sha256:{expected_sha}"
            or asset.get("size") != expected_bytes or expected_bytes <= 0):
        raise AssertionError("Published APK asset metadata does not match pinned binary manifest")


class ReleaseBaselineIdentityQA(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        cls.live = from_capture("published-releases.json")
        cls.pr20 = from_capture("pr20.json")
        cls.pr30 = from_capture("pr30.json")
        cls.compare = from_capture("pr20-pr30-compare.json")
        cls.hist = from_capture("historical-run.json")
        cls.att = from_capture("attestation-run.json")
        cls.hist_assets = from_capture("historical-artifacts.json")

    def test_all_five_binary_audited_baselines_preserved(self):
        m = self.manifest
        self.assertEqual(len(m["baselines"]), 5)
        self.assertEqual({x["versionCode"] for x in m["baselines"]}, REQUIRED)
        self.assertEqual(len({x["canonicalTag"] for x in m["baselines"]}), 5)
        self.assertTrue(all(x["actualHistoricalBinaryVerified"] for x in m["baselines"]))
        self.assertEqual(m["sourceProvenance"]["historicalAuditRun"], 49000133317)
        self.assertFalse(m["sourceProvenance"]["artifactContentReDownloadedNow"])
        self.assertEqual(m["canonicalAppId"], "com.indexesstore.nasqo_pro_erp")
        self.assertEqual(m["originalSignerCertificateSha256"],
                         "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197")

    def test_live_release_and_git_ref_provenance_match(self):
        for row in self.manifest["baselines"]:
            with self.subTest(tag=row["canonicalTag"]):
                tag = row["canonicalTag"]
                rel = by_tag(self.live, tag)
                ref = from_capture(f"ref-{tag}.json")
                self.assertEqual(ref["ref"], "refs/tags/" + tag)
                self.assertEqual(ref["object"]["type"], "commit")
                self.assertEqual(ref["object"]["sha"], rel["target_commitish"])
                self.assertEqual(rel["target_commitish"], row["verifiedGitRefSha"])
                self.assertEqual(rel["id"], row["releaseId"])
                self.assertTrue(rel["published_at"])
                self.assertEqual(rel["published_at"], row["releasePublishedAt"])
                self.assertEqual(baseline_version_code(tag), row["versionCode"])

    def test_published_apk_asset_ids_hash_sizes_and_checksum_manifests(self):
        for row in self.manifest["baselines"]:
            with self.subTest(tag=row["canonicalTag"]):
                rel = by_tag(self.live, row["canonicalTag"])
                apk = row["canonicalApk"]
                self.assertEqual(len(apk["sha256"]), 64)
                matching = [a for a in rel["assets"]
                            if a["id"] == apk["assetId"] and a["name"] == apk["filename"]]
                self.assertEqual(len(matching), 1)
                assert_asset_identity(matching[0], apk["sha256"], apk["bytes"])
                self.assertTrue(any(
                    a["name"] in {"SHA256SUMS.txt", "NASQO-PRO-ERP.apk.sha256"}
                    for a in rel["assets"]), "Missing historical checksum asset")

    def test_stable_preview_tag_aliases_match_source_and_distinct_asset_ids(self):
        total = 0
        for row in self.manifest["baselines"]:
            for alias in row["releaseTagAliases"]:
                total += 1
                tag = alias["tag"]
                with self.subTest(tag=tag):
                    rel = by_tag(self.live, tag)
                    ref = from_capture(f"ref-{tag}.json")
                    self.assertTrue(rel["prerelease"])
                    self.assertEqual(ref["object"]["type"], "commit")
                    self.assertEqual(ref["object"]["sha"], row["releaseTagTargetSha"])
                    self.assertEqual(rel["target_commitish"], row["releaseTagTargetSha"])
                    self.assertEqual(rel["id"], alias["releaseId"])
                    self.assertEqual(baseline_version_code(tag), row["versionCode"])
                    asset = next((a for a in rel["assets"]
                                  if a["id"] == alias["aliasApkAssetId"]), None)
                    assert_asset_identity(asset, row["canonicalApk"]["sha256"],
                                          row["canonicalApk"]["bytes"])
                    self.assertNotEqual(asset["id"], row["canonicalApk"]["assetId"])
        self.assertEqual(total, 2)
        self.assertEqual(self.manifest["coverage"]["verifiedAdditionalTagAliases"], 2)

    def test_generic_versioned_filename_aliases_and_1170_fallback(self):
        total_pairs = 0
        for row in self.manifest["baselines"]:
            names = row["apkFilenameAliases"]
            live_apks = [a for a in by_tag(self.live, row["canonicalTag"])["assets"]
                         if a["name"].endswith(".apk")]
            self.assertEqual({x["id"] for x in live_apks},
                             {x["assetId"] for x in names})
            for asset in names:
                matching = next((a for a in live_apks
                                 if a["id"] == asset["assetId"]), None)
                assert_asset_identity(matching, row["canonicalApk"]["sha256"],
                                      row["canonicalApk"]["bytes"])
            if row["versionCode"] in (1187, 1199):
                self.assertEqual(len(names), 2)
                self.assertIn("NASQO-PRO-ERP.apk", [a["name"] for a in names])
                self.assertIn(row["canonicalApk"]["filename"],
                              [a["name"] for a in names])
                self.assertEqual(len({a["assetId"] for a in names}), 2)
                total_pairs += 1
            if row["versionCode"] == 1170:
                self.assertEqual(len(names), 1)
                self.assertEqual(names[0]["name"], "NASQO-PRO-ERP-1.0.170.apk")
        self.assertEqual(total_pairs, 2)

    def test_latest_stable_preview_are_independently_resolved_excluding_drafts(self):
        published = [x for x in self.live if not x.get("draft")
                     and x.get("published_at")]
        stable = max((x for x in published if not x["prerelease"]),
                     key=lambda x: x["published_at"])
        preview = max((x for x in published if x["prerelease"]),
                      key=lambda x: x["published_at"])
        self.assertEqual(stable["tag_name"], "android-v1141")
        self.assertEqual(preview["tag_name"], "android-preview-v1199")
        self.assertEqual(stable["tag_name"], self.manifest["coverage"]["latestStableTag"])
        self.assertEqual(preview["tag_name"], self.manifest["coverage"]["latestPrereleaseTag"])
        # GitHub's workflow token need not expose draft releases. Inject a
        # draft as a negative control instead of treating permission-scoped
        # absence of drafts as a failed release-identity contract.
        simulated = [*self.live, {
            "tag_name": "android-preview-v9999", "draft": True,
            "prerelease": True, "published_at": None,
        }]
        published_again = [x for x in simulated if not x.get("draft")
                           and x.get("published_at")]
        self.assertEqual(max(
            (x for x in published_again if x["prerelease"]),
            key=lambda x: x["published_at"])["tag_name"],
            preview["tag_name"])

    def test_rebuilt_resolver_matrix_deduplicates_latest_and_fails_closed(self):
        m = self.manifest
        orig = m["baselines"]
        ordered = [next(r for r in orig if r["canonicalTag"] == tag)
                   for tag in ["android-v1141", "android-preview-v1199"]]
        ordered += orig
        candidates = [{"baseline_tag":r["canonicalTag"],
                       "sha256":r["canonicalApk"]["sha256"],
                       "apk_name":r["canonicalApk"]["filename"],
                       "run_full_acceptance":r in ordered[:2]}
                      for r in ordered]
        resolver = runpy.run_path(str(ROOT / "scripts/resolve-upgrade-matrix.py"))
        built = resolver["build_matrix"](candidates)
        expected = {r["canonicalTag"] for r in orig}
        self.assertEqual(len(built), 5)
        self.assertEqual({row["baseline_tag"] for row in built}, expected)
        latest = [m["coverage"]["latestStableTag"],
                  m["coverage"]["latestPrereleaseTag"]]
        self.assertEqual(len(validate_matrix_contract(built, expected, latest)), 5)
        with self.assertRaisesRegex(AssertionError, "Missing mandatory baseline"):
            validate_matrix_contract([x for x in built
                                      if x["baseline_tag"] != "android-v1138"],
                                     expected, latest)
        bad = copy.deepcopy(built)
        bad[0]["aliases"] = ["android-preview-v1199"]
        with self.assertRaisesRegex(AssertionError, "versionCode mismatch"):
            validate_matrix_contract(bad, expected, latest)
        tampered = copy.deepcopy(built)
        tampered[0]["sha256"] = "g" * 64
        with self.assertRaisesRegex(AssertionError, "malformed baseline APK SHA-256"):
            validate_matrix_contract(tampered, expected, latest)

    def test_historical_actions_are_real_and_scoped_not_current_candidate(self):
        self.assertEqual(self.hist["id"], 49000133317)
        self.assertEqual(self.hist["conclusion"], "success")
        self.assertEqual(self.hist["head_sha"],
                         "30496d6cca012757326d817406b24cf54f905409")
        self.assertEqual(self.att["id"], 49003705496)
        self.assertEqual(self.att["conclusion"], "success")
        self.assertEqual(self.att["head_sha"],
                         "44872ca73a54cdb2326f1ca2e3667a67b1dcedfc")
        originals = [x for x in self.hist_assets.get("artifacts", [])
                     if x["id"] == 16627651583]
        self.assertEqual(len(originals), 1)
        self.assertFalse(originals[0].get("expired", True))
        self.assertNotEqual(self.hist["head_sha"],
                            self.manifest["candidateBindings"]["latestProvisional"]["sourceSha"])

    def test_latest_candidate_has_unchanged_release_contract_but_not_approved(self):
        binding = self.manifest["candidateBindings"]
        self.assertEqual(self.pr20["number"], 20)
        self.assertEqual(self.pr30["number"], 30)
        self.assertEqual(self.pr20["head"]["sha"], binding["reference"]["sourceSha"])
        self.assertEqual(self.pr30["head"]["sha"], binding["latestProvisional"]["sourceSha"])
        self.assertEqual(self.pr30["base"]["sha"], self.pr20["head"]["sha"])
        self.assertTrue(self.pr20["draft"])
        self.assertTrue(self.pr30["draft"])
        self.assertEqual(self.compare["base_commit"]["sha"], self.pr20["head"]["sha"])
        self.assertEqual(self.compare["commits"][-1]["sha"], self.pr30["head"]["sha"])
        changed = {x["filename"] for x in self.compare.get("files", [])}
        self.assertTrue(COMPATIBLE.isdisjoint(changed),
                        "Release contracts changed between provisional candidates")
        self.assertFalse(binding["finalReleaseCandidateOwnerApproved"])
        self.assertIsNone(binding["finalImmutableCandidateSha"])
        self.assertIsNone(binding["actualSignedApkSha256"])
        self.assertIsNone(binding["actualSigningCertificateSha256"])
        self.assertIsNone(binding["actualVersionCode"])
        self.assertFalse(binding["signingPermissionProvidedInThisMission"])

    def test_no_false_permanent_closure_or_current_signed_claim(self):
        decisions = self.manifest["decisions"]
        self.assertEqual(decisions["permanentClosed"], 0)
        self.assertIn("PENDING", decisions["UPG-001"])
        self.assertIn("PENDING", decisions["GATE-01"])
        self.assertEqual(self.manifest["candidateBindings"]["signedUpgradeAcceptanceOnCurrentCandidate"], 0)
        self.assertFalse(self.manifest["sourceProvenance"]["apkBuildReproducibilityIndependentlyVerified"])


if __name__ == "__main__":
    unittest.main()
