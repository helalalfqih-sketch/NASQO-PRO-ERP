"""Negative controls for the framework metadata validator, not ERP runtime tests."""
import copy
import importlib.util
import json
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("framework", ROOT / "scripts/validate-erp-framework.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
BASE = "docs/erp-governance/"
REGISTRY = BASE + "skill-registry.json"
SEED = BASE + "FEATURE-CONTRACT-SEED.json"

class FrameworkStructureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        manifest = MODULE.read_json(ROOT, REGISTRY)
        seed = MODULE.read_json(ROOT, SEED)
        paths = {"AGENTS.md", REGISTRY, SEED, BASE + "FRAMEWORK-360.md", manifest["referencePack"], manifest["sourceRegister"]}
        paths.update(r["path"] for r in manifest["roles"])
        paths.update(p for c in seed["cases"] for p in c["testPointers"])
        for rel in paths:
            target = self.root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / rel, target)

    def mutate(self, path, fn):
        data = MODULE.read_json(self.root, path)
        fn(data)
        (self.root / path).write_text(json.dumps(data), encoding="utf-8")

    def test_real_manifest_structure(self):
        result = MODULE.validate(self.root)
        self.assertEqual(result["canonicalRoles"], 10)
        self.assertEqual(result["newRoles"], 7)
        self.assertEqual(result["productTestsExecuted"], 0)

    def test_duplicate_role_rejected(self):
        self.mutate(REGISTRY, lambda d: d["roles"].__setitem__(1, copy.deepcopy(d["roles"][0])))
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_missing_skill_rejected(self):
        (self.root / MODULE.read_json(self.root, REGISTRY)["roles"][1]["path"]).unlink()
        with self.assertRaises(OSError):
            MODULE.validate(self.root)

    def test_wrong_frontmatter_rejected(self):
        path = self.root / MODULE.read_json(self.root, REGISTRY)["roles"][1]["path"]
        path.write_text(path.read_text(encoding="utf-8").replace("name: nasqo-accounting-integrity", "name: wrong"), encoding="utf-8")
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_fake_release_acceptance_rejected(self):
        self.mutate(REGISTRY, lambda d: d.update(releaseAcceptance="PASS"))
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_fake_case_pass_rejected(self):
        self.mutate(SEED, lambda d: d["cases"][0]["platformEvidence"].update(web="PASS"))
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_fake_coverage_rejected(self):
        self.mutate(SEED, lambda d: d.update(coverageClaim=True))
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_incorrect_oracle_rejected(self):
        self.mutate(SEED, lambda d: d["pricingOracle"]["expected"].update(cogsMinor=0))
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_invalid_test_pointer_rejected(self):
        self.mutate(SEED, lambda d: d["cases"][0]["testPointers"].append("tests/nonexistent-framework-test.ts"))
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

    def test_missing_routing_rejected(self):
        (self.root / "AGENTS.md").write_text("# No skill routing\n", encoding="utf-8")
        with self.assertRaises(ValueError):
            MODULE.validate(self.root)

if __name__ == "__main__":
    unittest.main()
