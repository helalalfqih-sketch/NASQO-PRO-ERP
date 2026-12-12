#!/usr/bin/env python3
"""Independent negative GATE-04 proof; isolated, no signing or publication.

Unlike the existing static-source test, this loads the exact workflow's reject
step and executes its reviewed, allowlisted shell body. If it changes beyond
the safe echo/exit contract, the test fails BEFORE executing it.
"""
import re
import subprocess
import unittest
from pathlib import Path

from scripts.release_gates import validate_matrix_gate_summary

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/flutter-hybrid-preview.yml"


def publication_rejection_step():
    text = WORKFLOW.read_text(encoding="utf-8")
    match = re.search(r"(?ms)^  reject-legacy-publication:\n(.*?)(?=^  [a-zA-Z][a-zA-Z0-9-]*:\n|\\Z)", text)
    if not match:
        raise AssertionError("Missing reject-legacy-publication job")
    job = match.group(1)
    if not re.search(
        r"(?m)^    if: github.event_name == 'workflow_dispatch' && "
        r"\\(inputs.upload_tested_release == true \\|\\| inputs.publish_verified_candidate == true\\)$",
        job,
    ):
        raise AssertionError("Legacy publish inputs no longer select the rejection job")
    body = re.search(r"(?m)^        run: \\|\\n((?:^          .*\\n)+)", job)
    if not body:
        raise AssertionError("Reject job does not have a literal shell step")
    script = "\n".join(line[10:] for line in body.group(1).splitlines())
    commands = [line.strip() for line in script.splitlines() if line.strip()]
    if len(commands) != 2 or not re.fullmatch(
        r"echo 'Legacy publication is disabled\\.[^']*' >&2", commands[0]
    ) or commands[1] != "exit 1":
        raise AssertionError("Refuse to execute an unexpected shell command from workflow")
    return text, script


class Gate04IndependentNegativeAcceptance(unittest.TestCase):
    def test_release_job_keeps_readonly_permissions(self):
        text, _ = publication_rejection_step()
        self.assertIn("permissions:\n  contents: read", text)
        self.assertNotRegex(text, r"(?m)^\\s+contents: write\\s*$")

    def test_legacy_publication_step_exits_nonzero(self):
        _, script = publication_rejection_step()
        proc = subprocess.run(
            ["bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script],
            text=True, capture_output=True, timeout=5, check=False,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertIn("Legacy publication is disabled", proc.stderr)

    def test_missing_signed_matrix_fails_closed(self):
        with self.assertRaisesRegex(AssertionError, "Mandatory gate job"):
            validate_matrix_gate_summary(
                matrix_entries=[], job_results={}, evidence_dirs={},
                candidate_sha256="a" * 64, expected_head_sha="b" * 40,
                candidate_version_code=1205,
            )

    def test_failed_signed_matrix_job_fails_closed(self):
        with self.assertRaisesRegex(AssertionError, "Mandatory gate job signed-upgrade"):
            validate_matrix_gate_summary(
                matrix_entries=[], job_results={
                    "flutter-hybrid": "success",
                    "prepare-upgrade-matrix": "success",
                    "signed-upgrade": "failure",
                }, evidence_dirs={}, candidate_sha256="a" * 64,
                expected_head_sha="b" * 40, candidate_version_code=1205,
            )

    def test_verify_existing_run_requires_nonpublication(self):
        text, _ = publication_rejection_step()
        self.assertIn(
            "inputs.verify_existing_run != '' && inputs.publish_verified_candidate != true",
            text,
        )


if __name__ == "__main__":
    unittest.main()
