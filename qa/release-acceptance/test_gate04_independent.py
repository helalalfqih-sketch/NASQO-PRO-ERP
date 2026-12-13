"""GATE-04 independent negative acceptance against the exact immutable PR #20 source.

Runs the original guarded reject step only after strict allowlisting. This suite
never dispatches the production workflow, signs APKs, accesses credentials or
publishes a release.
"""
from __future__ import annotations

import re
import subprocess
import unittest
from pathlib import Path

from scripts.release_gates import validate_matrix_gate_summary

ROOT = Path(__file__).resolve().parents[2]
WF = ROOT / ".github/workflows/flutter-hybrid-preview.yml"
EXPECTED_WORKFLOW_BLOB = "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7"
HEAD_SOURCE = "7bbc553463d089e9a20841448ead077b9b8c2f5a"


def job_section(name: str) -> str:
    source = WF.read_text(encoding="utf-8")
    marker = f"  {name}:\n"
    if source.count(marker) != 1:
        raise AssertionError(f"Missing or duplicate job: {name}")
    body = source.split(marker, 1)[1]
    return re.split(r"(?m)^  [a-z][a-z0-9-]*:\n", body, maxsplit=1)[0]


def allowlisted_rejection_script() -> str:
    body = job_section("reject-legacy-publication")
    step = "      - name: Reject release writes outside the mandatory signed-upgrade gate\n"
    if body.count(step) != 1 or "        run: |\n" not in body:
        raise AssertionError("Publication rejection step modified or missing")
    run = body.split("        run: |\n", 1)[1]
    commands = []
    for line in run.splitlines():
        if not line.startswith("          "):
            break
        commands.append(line[10:].strip())
    expected = [
        "echo 'Legacy publication is disabled. This workflow produces verification evidence and candidate artifacts only.' >&2",
        "exit 1",
    ]
    if commands != expected:
        raise AssertionError("Never execute an unapproved release shell step")
    return "\n".join(commands) + "\n"


def matrix_jobs(build="success", prepared="success", upgrade="success"):
    return {
        "flutter-hybrid": build,
        "prepare-upgrade-matrix": prepared,
        "signed-upgrade": upgrade,
    }


def call_gate(jobs):
    return validate_matrix_gate_summary(
        matrix_entries=[],
        job_results=jobs,
        evidence_dirs={},
        candidate_sha256="a" * 64,
        expected_head_sha="b" * 40,
        candidate_version_code=1205,
    )


class Gate04IndependentReview(unittest.TestCase):
    def test_workflow_is_exact_release_source_and_read_only(self):
        blob = subprocess.run(
            ["git", "hash-object", str(WF)],
            check=True, text=True, capture_output=True,
        ).stdout.strip()
        self.assertEqual(blob, EXPECTED_WORKFLOW_BLOB)
        self.assertIn("permissions:\n  contents: read", WF.read_text())
        self.assertNotRegex(WF.read_text(), r"(?m)^\s+contents: write\s*$")

    def test_both_legacy_publish_flags_reach_rejection_job(self):
        job = job_section("reject-legacy-publication")
        require = (
            "if: github.event_name == 'workflow_dispatch' && "
            "(inputs.upload_tested_release == true || inputs.publish_verified_candidate == true)"
        )
        self.assertIn(require, job)
        self.assertIn("exit 1", job)
        self.assertEqual(job.count("      - name:"), 1)

    def test_original_rejection_step_actually_fails(self):
        p = subprocess.run(
            ["bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c",
             allowlisted_rejection_script()],
            capture_output=True, text=True, check=False, timeout=4,
        )
        self.assertEqual(p.returncode, 1)
        self.assertIn("Legacy publication is disabled", p.stderr)

    def test_matrix_missing_and_skipped_are_not_accepted(self):
        for jobs in [
            {},
            matrix_jobs(build="skipped"),
            matrix_jobs(prepared="skipped"),
            matrix_jobs(upgrade="skipped"),
        ]:
            with self.subTest(jobs=jobs), self.assertRaisesRegex(AssertionError, "Mandatory gate job"):
                call_gate(jobs)

    def test_matrix_failed_and_cancelled_are_not_accepted(self):
        for result in ["failure", "cancelled", "timed_out"]:
            for key in ["flutter-hybrid", "prepare-upgrade-matrix", "signed-upgrade"]:
                jobs = matrix_jobs()
                jobs[key] = result
                with self.subTest(key=key, result=result), self.assertRaisesRegex(
                    AssertionError, "Mandatory gate job"
                ):
                    call_gate(jobs)

    def test_all_success_without_evidence_remains_rejected(self):
        with self.assertRaisesRegex(AssertionError, "Upgrade matrix is empty"):
            call_gate(matrix_jobs())

    def test_signed_matrix_reaches_gate_even_on_failure(self):
        gate = job_section("signed-upgrade-gate")
        self.assertIn("needs: [flutter-hybrid, prepare-upgrade-matrix, signed-upgrade]", gate)
        self.assertIn(
            "if: always() && github.event_name == 'workflow_dispatch' && inputs.signed_candidate == true",
            gate,
        )
        self.assertIn("validate_matrix_gate_summary(", gate)
        self.assertIn("require_purchase_acceptance=True", gate)
        self.assertIn("expected_head_sha=os.environ['EXPECTED_HEAD_SHA']", gate)
        self.assertIn("candidate_version_code=cand_info['versionCode']", gate)

    def test_existing_artifact_mode_cannot_publish(self):
        job = job_section("verify-arabic-name")
        self.assertIn("inputs.publish_verified_candidate != true", job)
        self.assertIn("inputs.upload_tested_release != true", job)
        self.assertIn('test "$OTHER_ACTIONS" = false', job)
        self.assertIn('test "$PUBLISH" = false', job)
        self.assertIn("contents: read", job)

    def test_other_workflows_do_not_directly_publish_mobile_artifacts(self):
        malicious = [
            r"\bgh\s+release\s+(?:create|upload|delete|edit)\b",
            r"(?i)\bfastlane\s+(?:supply|deliver)\b",
            r"(?i)\bgradle\s+publish\b",
            r"(?i)uses:\s*[^#\n]*(?:upload-google-play|google-play-publish)",
        ]
        for wf in sorted((ROOT / ".github/workflows").glob("*.yml")):
            with self.subTest(workflow=wf.name):
                text = wf.read_text(encoding="utf-8")
                for rule in malicious:
                    self.assertNotRegex(text, rule)

    def test_previous_proof_is_independent_of_signing_and_production(self):
        source = WF.read_text(encoding="utf-8")
        self.assertIn("name: Flutter hybrid offline preview (no deployment)", source)
        self.assertIn("name: nasqo-signed-preview", source)
        self.assertNotIn("gh release create", source)
        self.assertNotIn("contents: write", source)


if __name__ == "__main__":
    unittest.main()
