#!/usr/bin/env python3
"""Execute the actual allowlisted publication-rejection step in isolation.

This is an independent fail-closed GATE-04 regression. It does not sign,
dispatch publishing, contact external systems, or access production secrets.
"""
import subprocess
import unittest
from pathlib import Path
from scripts.release_gates import validate_matrix_gate_summary

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/flutter-hybrid-preview.yml"


def publication_rejection_step():
    text = WORKFLOW.read_text(encoding="utf-8")
    tag = "  reject-legacy-publication:\n"
    if tag not in text or "  export-play-signing-key:\n" not in text:
        raise AssertionError("Legacy reject job structure changed")
    job = text.split(tag, 1)[1].split("  export-play-signing-key:\n", 1)[0]
    guard = (
        "    if: github.event_name == 'workflow_dispatch' && "
        "(inputs.upload_tested_release == true || "
        "inputs.publish_verified_candidate == true)"
    )
    if guard not in job:
        raise AssertionError("Missing legacy publication rejection guard")
    marker = "        run: |\n"
    if marker not in job:
        raise AssertionError("No runnable isolated reject step")
    lines = []
    for line in job.split(marker, 1)[1].splitlines():
        if not line.startswith("          "):
            break
        lines.append(line[10:])
    commands = [line.strip() for line in lines if line.strip()]
    if (
        len(commands) != 2
        or not commands[0].startswith("echo 'Legacy publication is disabled.")
        or not commands[0].endswith("' >&2")
        or commands[1] != "exit 1"
    ):
        raise AssertionError("Unexpected command; execution intentionally refused")
    return text, "\n".join(commands) + "\n"


class Gate04IndependentNegativeAcceptance(unittest.TestCase):
    def test_workflow_must_be_read_only(self):
        text, _ = publication_rejection_step()
        self.assertIn("permissions:\n  contents: read", text)
        self.assertNotIn("contents: write", text)

    def test_legacy_publication_step_fails_in_isolation(self):
        _, script = publication_rejection_step()
        p = subprocess.run(
            ["bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script],
            capture_output=True, text=True, timeout=5, check=False,
        )
        self.assertEqual(p.returncode, 1)
        self.assertIn("Legacy publication is disabled", p.stderr)

    def test_missing_signed_matrix_must_reject(self):
        with self.assertRaisesRegex(AssertionError, "Mandatory gate job"):
            validate_matrix_gate_summary(
                matrix_entries=[], job_results={}, evidence_dirs={},
                candidate_sha256="a" * 64, expected_head_sha="b" * 40,
                candidate_version_code=1205,
            )

    def test_failed_signed_matrix_job_must_reject(self):
        with self.assertRaisesRegex(AssertionError, "Mandatory gate job signed-upgrade"):
            validate_matrix_gate_summary(
                matrix_entries=[],
                job_results={
                    "flutter-hybrid": "success",
                    "prepare-upgrade-matrix": "success",
                    "signed-upgrade": "failure",
                },
                evidence_dirs={},
                candidate_sha256="a" * 64, expected_head_sha="b" * 40,
                candidate_version_code=1205,
            )

    def test_existing_artifact_mode_cannot_publish(self):
        text, _ = publication_rejection_step()
        self.assertIn(
            "inputs.verify_existing_run != '' && inputs.publish_verified_candidate != true",
            text,
        )


if __name__ == "__main__":
    unittest.main()
