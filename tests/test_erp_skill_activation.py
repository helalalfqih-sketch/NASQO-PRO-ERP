"""Independent negative controls for explicit NASQO skill instruction loading.

These tests execute the loader and source-route selection, not an AI agent,
not Flutter installed app, not financial production state, and not release.
"""
from __future__ import annotations
import copy
import hashlib
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOADER = ROOT / "scripts/activate-erp-skills.py"
SPEC = importlib.util.spec_from_file_location("nasqo_skill_loader", LOADER)
L = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(L)
ROLES = {"ERP-DOMAIN","ACCOUNTING","INVENTORY","INVOICE","UX","DATABASE",
         "LEGACY","FULL-QA","RUNTIME","RELEASE"}
AGENTS = {
    "AUDIT-01":{"ERP-DOMAIN","UX"},
    "AUDIT-02":{"UX"},
    "AUDIT-03":{"ACCOUNTING","INVENTORY","INVOICE"},
    "AUDIT-04":{"DATABASE","LEGACY"},
    "AUDIT-05":{"RUNTIME","FULL-QA"},
    "AUDIT-06":{"RELEASE","ERP-DOMAIN","FULL-QA"},
}

def sandbox_copy():
    tmp = tempfile.TemporaryDirectory()
    root = Path(tmp.name)
    m, reg = L.validate_package(ROOT)
    paths = {"AGENTS.md", "docs/erp-governance/FRAMEWORK-360.md",
             L.ACTIVATION, L.REGISTRY, L.SOURCES}
    paths.update(r["path"] for r in reg["roles"])
    paths.update(d["sourcePath"] for d in m["taskRoutes"].values())
    paths.update(m["dependencies"]["uiSupportPaths"].values())
    for role in reg["roles"]:
        text = (ROOT / role["path"]).read_text(encoding="utf-8")
        for token in L.FILE_POINTER.findall(text):
            paths.add("flutter_app/" + token if token.startswith("test/") else token)
    for path in paths:
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / path, target)
    return tmp, root

class ERPActivationTests(unittest.TestCase):
    def test_canonical_registry_and_all_referenced_files(self):
        matrix, reg = L.validate_package(ROOT)
        self.assertEqual(len(reg["roles"]), 10)
        self.assertEqual({r["id"] for r in reg["roles"]}, ROLES)
        self.assertEqual(len(matrix["taskRoutes"]), 10)
        self.assertEqual(set(matrix["agents"]), set(AGENTS))
        self.assertTrue(matrix["activationContract"]["explicitLoadingRequiredIfNoVerifiedAutomaticDiscovery"])
        self.assertFalse(matrix["activationContract"]["registryPresenceIsActivation"])

    def test_each_of_ten_skills_is_explicitly_read_and_hashed(self):
        matrix, registry = L.validate_package(ROOT)
        for task, details in matrix["taskRoutes"].items():
            with self.subTest(task=task):
                result = L.selection(ROOT, tasks=[task])
                self.assertIn(details["id"], result["selectedRoleIDs"])
                self.assertIn("ERP-DOMAIN", result["selectedRoleIDs"])
                self.assertFalse(result["providerAutoDiscoveryVerified"])
                self.assertFalse(result["agentFollowedInstructionsVerified"])
                self.assertEqual(result["productAcceptance"], "NOT_INFERRED")
                self.assertTrue(details["positiveAcceptance"])
                self.assertTrue(details["negativeGuard"])
                self.assertIn(details["sourcePath"],
                              [d["path"] for d in L.load_documents(ROOT,[details["sourcePath"]])])
                required = next(r["path"] for r in registry["roles"] if r["id"] == details["id"])
                chosen = next(d for d in result["documents"] if d["path"] == required)
                self.assertGreater(chosen["bytes"], 400)
                self.assertEqual(hashlib.sha256(chosen["content"].encode()).hexdigest(),
                                 chosen["sha256"])

    def test_all_six_agents_have_exact_primary_routes_and_domain_prerequisites(self):
        for agent, primary in AGENTS.items():
            result = L.selection(ROOT, agent=agent)
            self.assertTrue(primary.issubset(result["selectedRoleIDs"]))
            self.assertIn("ERP-DOMAIN", result["selectedRoleIDs"])
            self.assertEqual(len(result["documentPaths"]),len(set(result["documentPaths"])))
            self.assertEqual(result["explicitInstructionsLoaded"],len(result["documentPaths"]))
            if agent == "AUDIT-06":
                self.assertTrue({"RELEASE","FULL-QA","RUNTIME"}.issubset(result["selectedRoleIDs"]))

    def test_audit02_platform_specific_ui_skill_separation(self):
        web = L.selection(ROOT, agent="AUDIT-02", platform="web")
        android = L.selection(ROOT, agent="AUDIT-02", platform="android")
        both = L.selection(ROOT, agent="AUDIT-02", platform="both")
        self.assertIn(".agents/skills/nasqo-react-ui-quality/SKILL.md",web["documentPaths"])
        self.assertIn(".agents/skills/nasqo-react-bits-review/SKILL.md",web["documentPaths"])
        self.assertNotIn(".agents/skills/nasqo-flutter-native-quality/SKILL.md",web["documentPaths"])
        self.assertIn(".agents/skills/nasqo-flutter-native-quality/SKILL.md",android["documentPaths"])
        self.assertNotIn(".agents/skills/nasqo-react-ui-quality/SKILL.md",android["documentPaths"])
        self.assertEqual(len(both["documentPaths"]),
                         len(web["documentPaths"])+1)

    def test_cross_domain_multitask_has_one_copy_of_each_skill(self):
        result = L.selection(ROOT, tasks=["invoice-price","inventory-valuation","database"])
        self.assertEqual({"ERP-DOMAIN","INVENTORY","INVOICE","DATABASE"},set(result["selectedRoleIDs"]))
        self.assertEqual(len(result["documentPaths"]), len(set(result["documentPaths"])))

    def test_full_content_emission_is_not_a_json_only_activation_claim(self):
        proc = subprocess.run([sys.executable,str(LOADER),"--task","accounting-posting",
                               "--format","text"],cwd=ROOT,capture_output=True,text=True)
        self.assertEqual(proc.returncode,0,proc.stderr)
        self.assertIn("===== BEGIN FILE AGENTS.md",proc.stdout)
        self.assertIn("===== BEGIN FILE .agents/skills/nasqo-accounting-integrity/SKILL.md",
                      proc.stdout)
        self.assertIn("independent expected-value ledger",proc.stdout)
        self.assertIn("END LOAD — this only supplies full instructions",proc.stdout)

    def test_json_receipt_refuses_to_claim_agent_activation_or_product_acceptance(self):
        proc = subprocess.run([sys.executable,str(LOADER),"--agent","AUDIT-05",
                               "--format","json"],cwd=ROOT,capture_output=True,text=True)
        self.assertEqual(proc.returncode,0,proc.stderr)
        data = json.loads(proc.stdout)
        self.assertFalse(data["instructionTextEmitted"])
        self.assertFalse(data["providerAutoDiscoveryVerified"])
        self.assertFalse(data["agentFollowedInstructionsVerified"])
        self.assertEqual(data["productAcceptance"],"NOT_INFERRED")

    def test_performance_guidance_is_offline_and_scoped(self):
        expected = {"android-profiler", "sql-optimization", "react-performance", "dart-optimization"}
        def routed(agent, platform="both"):
            return {r["id"] for r in L.selection(ROOT, agent=agent, platform=platform)["performanceGuidance"]}
        self.assertEqual(routed("AUDIT-01"), set())
        self.assertEqual(routed("AUDIT-02", "web"), {"react-performance"})
        self.assertEqual(routed("AUDIT-02", "android"), {"android-profiler", "dart-optimization"})
        self.assertEqual(routed("AUDIT-03"), {"sql-optimization"})
        self.assertEqual(routed("AUDIT-04"), {"sql-optimization", "dart-optimization"})
        self.assertEqual(routed("AUDIT-05"), expected)
        self.assertEqual(routed("AUDIT-06"), expected)
        emitted = subprocess.check_output([sys.executable, str(LOADER), "--agent", "AUDIT-05"], text=True)
        for key in expected:
            self.assertEqual(emitted.count("NASQO guidance " + key + " @ "), 1)
        self.assertIn("SQLite query plans", emitted)
        self.assertNotIn("https://skillselion.com", emitted)

    def test_unpinned_or_duplicate_performance_source_fails_closed(self):
        tmp, root = sandbox_copy()
        self.addCleanup(tmp.cleanup)
        file = root / L.SOURCES
        contents = json.loads(file.read_text())
        row = next(r for r in contents["sources"] if r["id"] == "sql-optimization")
        for key, value in (("sha256", ""), ("version", "main"), ("license", "unknown")):
            saved = row[key]
            row[key] = value
            file.write_text(json.dumps(contents))
            with self.assertRaises(L.ActivationContractError):
                L.selection(root, agent="AUDIT-05")
            row[key] = saved
        contents["sources"].append(row)
        file.write_text(json.dumps(contents))
        with self.assertRaises(L.ActivationContractError):
            L.selection(root, agent="AUDIT-05")

    def test_unknown_agent_and_task_rejected(self):
        with self.assertRaises(L.ActivationContractError):L.selection(ROOT,agent="AUDIT-99")
        with self.assertRaises(L.ActivationContractError):L.selection(ROOT,tasks=["unreviewed-feature"])
        with self.assertRaises(L.ActivationContractError):L.selection(ROOT)
        with self.assertRaises(L.ActivationContractError):L.selection(ROOT,verify_all=True,agent="AUDIT-01")

    def test_negative_missing_skill_and_wrong_frontmatter(self):
        tmp,root = sandbox_copy();self.addCleanup(tmp.cleanup)
        matrix,reg=L.validate_package(root)
        path=root/reg["roles"][1]["path"]
        old=path.read_text(encoding="utf-8")
        path.write_text(old.replace("name: nasqo-accounting-integrity","name: wrong-name"))
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)
        path.unlink()
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)

    def test_negative_duplicate_role_unknown_scope_and_unsafe_path(self):
        tmp,root=sandbox_copy();self.addCleanup(tmp.cleanup)
        path=root/L.REGISTRY;original=json.loads(path.read_text())
        altered=copy.deepcopy(original)
        altered["roles"][1]["id"]=altered["roles"][0]["id"]
        path.write_text(json.dumps(altered))
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)
        path.write_text(json.dumps(original))
        a=root/L.ACTIVATION;manifest=json.loads(a.read_text())
        invalid=copy.deepcopy(manifest);invalid["taskRoutes"]["accounting-posting"]["id"]="NOT_A_ROLE"
        a.write_text(json.dumps(invalid))
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)
        invalid=copy.deepcopy(manifest)
        invalid["taskRoutes"]["accounting-posting"]["sourcePath"]="../../production.sqlite"
        a.write_text(json.dumps(invalid))
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)

    def test_negative_fake_auto_discovery_rejected(self):
        tmp,root=sandbox_copy();self.addCleanup(tmp.cleanup)
        a=root/L.ACTIVATION;matrix=json.loads(a.read_text())
        matrix["activationContract"]["autoDiscovery"]="VERIFIED_EVERYWHERE"
        a.write_text(json.dumps(matrix))
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)

    def test_negative_missing_source_reference_rejected(self):
        tmp,root=sandbox_copy();self.addCleanup(tmp.cleanup)
        reg=L.read_json(root,L.REGISTRY)
        path=root/reg["roles"][1]["path"]
        path.write_text(path.read_text()+"\nRead tests/this-file-does-not-exist.ts")
        with self.assertRaises(L.ActivationContractError):L.validate_package(root)

    def test_original_web_android_source_borders_are_not_collapsed(self):
        task = L.read_json(ROOT,L.ACTIVATION)["taskRoutes"]
        for name in ("accounting-posting","inventory-valuation","invoice-price","database","compatibility"):
            self.assertEqual(task[name]["platform"],"SOURCE_OR_SYNTHETIC_ONLY")
        for name in ("runtime","release","full-product"):
            self.assertTrue(task[name]["realPhysicalAndroidRequiredForFinal"])
        self.assertFalse(L.selection(ROOT,verify_all=True)["agentFollowedInstructionsVerified"])

if __name__=="__main__":
    unittest.main()
