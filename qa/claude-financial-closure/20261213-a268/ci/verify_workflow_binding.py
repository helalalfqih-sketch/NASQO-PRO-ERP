"""Verify the continuation's CI binding preserves the complete prior matrix.

This validates configuration and source-path availability only. It does not run
GitHub Actions, sign an APK, or certify any financial or installed acceptance.
"""
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess

import yaml

ROOT = Path(__file__).resolve().parents[4]
WORKFLOW = ".github/workflows/gpt-master-reconciled-acceptance.yml"
BASELINE = "4ba1f28759ff8934e9e8a3f1978ee45360aca1b4"
BRANCH = "agent/claude-financial-closure-20261213-a268"
PRIOR_BRANCH = "integration/nasqo-final-closure-20261213-v5"
STEP = "Execute complete financial continuation regression on the exact source"
OUTPUT = Path(__file__).with_name("WORKFLOW-BINDING.json")

before_bytes = subprocess.check_output(["git", "show", f"{BASELINE}:{WORKFLOW}"], cwd=ROOT)
after_bytes = (ROOT / WORKFLOW).read_bytes()
before_text, after_text = before_bytes.decode(), after_bytes.decode()
# BaseLoader retains GitHub's `on` key as a string rather than YAML 1.1 boolean.
before = yaml.load(before_text, Loader=yaml.BaseLoader)
after = yaml.load(after_text, Loader=yaml.BaseLoader)
assert isinstance(before, dict) and isinstance(after, dict)
assert BRANCH not in before["on"]["push"]["branches"]
assert after["on"]["push"]["branches"] == before["on"]["push"]["branches"] + [BRANCH]

prior_guard = f"github.ref_name == '{PRIOR_BRANCH}'"
extended_guard = f"({prior_guard} || github.ref_name == '{BRANCH}')"
assert before_text.count(prior_guard) == 5
assert after_text.count(extended_guard) == 5
bash_extension = f' || "$GITHUB_REF_NAME" == "{BRANCH}"'
assert after_text.count(bash_extension) == 1

added = [step for step in after["jobs"]["web-and-financial"]["steps"] if step.get("name") == STEP]
assert len(added) == 1
new_step = added[0]
assert new_step["if"] == "${{ (success() || failure()) && github.ref_name == '" + BRANCH + "' }}"
assert "continue-on-error" not in new_step
assert new_step["shell"] == "bash" and new_step["env"] == {"NODE_ENV": "test"}
assert 'exit "$financial_exit"' in new_step["run"]
assert "unset NASQO_SQLITE_PATH" in new_step["run"]
subprocess.run(["bash", "-n"], input=new_step["run"].encode(), cwd=ROOT, check=True)

# Removing only the explicitly authorized additions must reproduce every byte
# of the original workflow, including all commands, locks and assertions.
restored = after_text.replace(f"      - {BRANCH}\n", "", 1)
start = restored.index(f"      - name: {STEP}\n")
end = restored.index("      - uses: actions/upload-artifact@v4\n", start)
restored = restored[:start] + restored[end:]
restored = restored.replace(extended_guard, prior_guard).replace(bash_extension, "")
assert restored.encode() == before_bytes, "Unexpected original workflow mutation"

def expanded_jobs(document):
    return sum(len(job.get("strategy", {}).get("matrix", {}).get("include", [])) or 1
               for job in document["jobs"].values())

assert list(before["jobs"]) == list(after["jobs"])
assert expanded_jobs(before) == expanded_jobs(after) == 12
assert len(before["jobs"]) == len(after["jobs"]) == 7
command = new_step["run"].split("node --import tsx --test --test-reporter=tap", 1)[1]
command = command.split('> "$E/financial-continuation.tap"', 1)[0]
paths = re.findall(r"tests/[A-Za-z0-9_./-]+", command)
assert len(paths) == len(set(paths)) == 33
assert all((ROOT / path).is_file() for path in paths), "A required test is missing"

broad = ["financial-input.test.mjs", "money-math-boundaries.test.mjs",
         "historical-return-evidence.test.mjs", "inv-001-exact-valuation.test.ts",
         "journal-001-integrity-matrix.test.ts", "settlement-boundaries.test.mjs",
         "inventory-reconciliation.test.mjs", "legacy-fiscal-rollback.test.mjs",
         "fiscal-restore-boundaries.test.mjs", "web-catalog-purchase-default.test.mjs",
         "unified-sqlite.test.ts"]
deep = ["erp-input.test.ts", "erp-posting-boundaries.test.ts",
        "erp-stock-sale-journal.test.ts", "accounting-audit-25.test.ts",
        "balance-sheet-inventory-currency.test.ts", "invoice-catalog-currency.test.mjs",
        "invoice-manual-unit-price.test.mjs"]
assert all(f"tests/{path}" in paths for path in broad + deep)

result = {
    "scope": "Workflow syntax and exact preservation validation; no CI execution claimed",
    "verified_at_utc": datetime.now(timezone.utc).isoformat(),
    "baseline_sha": BASELINE,
    "continuation_branch": BRANCH,
    "workflow": WORKFLOW,
    "baseline_sha256": sha256(before_bytes).hexdigest(),
    "continuation_sha256": sha256(after_bytes).hexdigest(),
    "parser": {"package": "PyYAML", "version": yaml.__version__, "loader": "BaseLoader"},
    "original_recovered_byte_for_byte": True,
    "job_definition_count_before": len(before["jobs"]),
    "job_definition_count_after": len(after["jobs"]),
    "expanded_mandatory_jobs_before": expanded_jobs(before),
    "expanded_mandatory_jobs_after": expanded_jobs(after),
    "job_ids": list(after["jobs"]),
    "no_removed_jobs": True,
    "no_removed_original_steps": True,
    "original_commands_assertions_locks_and_action_versions_preserved": True,
    "existing_yaml_branch_guards_extended": 5,
    "existing_bash_branch_guards_extended": 1,
    "step_counts": {
        key: {"before": len(before["jobs"][key]["steps"]),
              "after": len(after["jobs"][key]["steps"])}
        for key in before["jobs"]
    },
    "new_step": deepcopy(new_step),
    "financial_test_path_count": len(paths),
    "financial_test_paths": paths,
    "command_argv": ["node", "--import", "tsx", "--test", "--test-reporter=tap", *paths],
    "original_broad_paths_included": [f"tests/{path}" for path in broad],
    "original_deep_paths_included": [f"tests/{path}" for path in deep],
    "all_test_paths_exist": True,
    "new_step_bash_syntax_valid": True,
    "original_suite_definition_source": "https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/cd351d59e1d62ad388deb3d5d438dfc645dd7c4a/qa/audit03-financial-closure/run-validation.py",
    "duplicate_test_paths": [],
    "prior_step_failure_is_not_suppressed": True,
    "production_signing_release_or_dispatch_added": False,
    "ci_result": "NOT_EXECUTED_BY_THIS_VALIDATOR",
}
OUTPUT.write_text(json.dumps(result, indent=2) + "\n")
print(json.dumps({"status": "PASS", "mandatory_jobs": 12,
                  "test_paths": len(paths), "manifest": str(OUTPUT.relative_to(ROOT))}))
