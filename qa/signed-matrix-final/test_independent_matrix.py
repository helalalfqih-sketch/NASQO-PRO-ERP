"""Independent matrix decision regression checks (no emulator, signing or publication)."""
from __future__ import annotations

import copy
import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from verify_evidence import (
    MATRIX, SOURCE, SIGNER, EXPECTED_CODES, digest,
    verify_matrix_source_contract, verify_blocked_closure_and_regressions,
    verify_no_current_common_signed_candidate, verify_zip,
    verify_baseline_contract
)


class FiveBaselineIndependentDecisions(unittest.TestCase):
    def setUp(self):
        self.matrix = json.loads(MATRIX.read_text(encoding="utf8"))

    def test_five_exact_baselines_and_separate_A_B_C_ownership(self):
        verify_matrix_source_contract(self.matrix)
        self.assertEqual(tuple(row["versionCode"] for row in self.matrix["baselineDecisions"]),EXPECTED_CODES)
        self.assertEqual([row["shard"] for row in self.matrix["baselineDecisions"]],
                         ["A","A","B","B","C"])
        self.assertEqual([row["shardPR"] for row in self.matrix["baselineDecisions"]],
                         [40,40,41,41,42])

    def test_all_current_cases_are_unexecuted_not_skipped_or_passed(self):
        for row in self.matrix["baselineDecisions"]:
            self.assertFalse(row["upgradeAttempted"])
            self.assertFalse(row["requiredCaseSkipped"])
            self.assertIsNone(row["currentSignedRuntimeArtifactId"])
            self.assertIsNone(row["actualInstallLogArtifact"])
            self.assertTrue(all(v=="NOT_VERIFIED_FOR_CURRENT_SIGNED_CANDIDATE"
                                for v in row["checks"].values()))
        verify_blocked_closure_and_regressions(self.matrix,self.matrix["baselineDecisions"])

    def test_forged_independent_acceptance_is_rejected(self):
        for field,value in [
            ("matrixAccepted",True), ("independentSignedUpgradesAccepted",5),
            ("publicationAuthorized",True)]:
            with self.subTest(field=field):
                fake=copy.deepcopy(self.matrix)
                fake["decision"][field]=value
                with self.assertRaises(AssertionError):
                    verify_blocked_closure_and_regressions(fake,fake["baselineDecisions"])

    def test_unapproved_permanent_closure_cannot_be_reported(self):
        fake=copy.deepcopy(self.matrix)
        fake["decision"]["permanentClosureProposals"]["UPG_002"]="ELIGIBLE"
        with self.assertRaises(AssertionError):
            verify_blocked_closure_and_regressions(fake,fake["baselineDecisions"])

    def test_old_signed_five_of_five_cannot_be_transferred_to_new_sha(self):
        fake=copy.deepcopy(self.matrix)
        fake["historicalDifferentSourceRun"]["usableForCurrentMatrix"]=True
        with self.assertRaises(AssertionError):
            verify_blocked_closure_and_regressions(fake,fake["baselineDecisions"])

    def test_merged_baselines_or_duplicate_release_hash_are_not_accepted(self):
        for operation in ("remove","duplicate"):
            with self.subTest(operation=operation):
                fake=copy.deepcopy(self.matrix)
                if operation=="remove":
                    fake["baselineDecisions"].pop()
                else:
                    fake["baselineDecisions"][4]["versionCode"]=1138
                with self.assertRaises(AssertionError):
                    verify_baseline_contract(fake,{},{})

    def test_one_fake_candidate_artifact_breaks_no_candidate_invariant(self):
        fake=copy.deepcopy(self.matrix)
        fake["approvedCommonSignedApkSha256"]="f"*64
        live={"total_count":7,"artifacts":[
            {"name":"nasqo-signed-preview","expired":False,
             "workflow_run":{"head_sha":fake["historicalDifferentSourceRun"]["sourceSha"]}}
            for _ in range(7)]}
        with self.assertRaises(AssertionError):
            verify_no_current_common_signed_candidate(fake,live)

    def test_wrong_signer_or_wrong_workflow_pin_blocks(self):
        for field in ("historicalSignerCertificateSha256","releaseWorkflowGitBlob"):
            with self.subTest(field=field):
                fake=copy.deepcopy(self.matrix)
                if field=="historicalSignerCertificateSha256":
                    fake[field]="0"*64
                else:
                    fake["originalContracts"][field]="a"*40
                with self.assertRaises(AssertionError):
                    verify_matrix_source_contract(fake)

    def test_checksum_mismatch_or_missing_internal_file_is_fatal(self):
        with tempfile.TemporaryDirectory() as folder:
            target=Path(folder)/"synthetic.zip"
            with zipfile.ZipFile(target,"w") as z:
                z.writestr("sample.json","{}")
                z.writestr("SHA256SUMS","0"*64+"  sample.json\n")
            actual=digest(target.read_bytes())
            with self.assertRaises(AssertionError):
                verify_zip(target,actual,1)
            with self.assertRaises(AssertionError):
                verify_zip(target,"0"*64,1)

    def test_same_source_without_real_runtime_artifact_is_not_a_pass(self):
        for row in self.matrix["baselineDecisions"]:
            self.assertEqual(row["historicalIdentityStatus"],
                             "VERIFIED_WITH_PUBLISHED_RELEASE_AND_PRIOR_BINARY_AUDIT")
            self.assertNotEqual(row["independentDecision"],"PASS")
            self.assertIsNone(row["currentSignedCandidateApkSha256"])
            self.assertIsNone(row["beforeStateEvidence"])


if __name__=="__main__":
    unittest.main()
