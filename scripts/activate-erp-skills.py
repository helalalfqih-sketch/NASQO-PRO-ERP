#!/usr/bin/env python3
"""Explicit, provider-neutral repository skill loader. NOT an AI auto-discovery API.

Success means that the *requested full instruction bytes* were loaded and
emitted to the caller, not that an autonomous agent complied with them or
that application/Android/release acceptance passed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ACTIVATION = "docs/erp-governance/SKILL-ACTIVATION-MATRIX.json"
REGISTRY = "docs/erp-governance/skill-registry.json"
SOURCES = "docs/erp-governance/FRAMEWORK-SOURCES.json"
PERFORMANCE = {"android-profiler", "sql-optimization", "react-performance", "dart-optimization"}
HEADER = ("AGENTS.md", "docs/erp-governance/FRAMEWORK-360.md")
ROLE_NAME = re.compile(r"^[a-z][a-z0-9-]*$")
FILE_POINTER = re.compile(
    r"(?<![A-Za-z0-9_./])(?:flutter_app/test|test|tests|docs|src|server|scripts)/"
    r"[A-Za-z0-9_./-]+\.(?:ts|tsx|mjs|dart|md|json|py)"
)

class ActivationContractError(ValueError):
    """Reject ambiguous, untrusted, missing, or duplicated skill routing."""

def require(condition: bool, message: str) -> None:
    if not condition:
        raise ActivationContractError(message)

def read_json(root: Path, path: str) -> dict:
    return json.loads((root / path).read_text(encoding="utf-8"))

def restricted_path(root: Path, rel: str) -> Path:
    require(isinstance(rel, str) and bool(rel) and not rel.startswith("/"),
            "invalid skill file path")
    require(not set(Path(rel).parts) & {"..", "."}, "path traversal in skill")
    full = (root / rel).resolve()
    require(full.is_relative_to(root.resolve()) and full.is_file(), "missing or escaped skill: " + rel)
    return full

def load_documents(root: Path, relpaths: list[str]) -> list[dict]:
    result = []
    for path in relpaths:
        full = restricted_path(root, path)
        content = full.read_text(encoding="utf-8")
        data = content.encode("utf-8")
        result.append({
            "path": path,
            "content": content,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        })
    return result

def verify_local_references(root: Path, document: str) -> list[str]:
    # Dart test/ paths are relative to the flutter_app working directory.
    missing = []
    for rel in sorted(set(FILE_POINTER.findall(document))):
        resolved = "flutter_app/" + rel if rel.startswith("test/") else rel
        try:
            restricted_path(root, resolved)
        except ActivationContractError:
            missing.append(resolved)
    return missing

def performance_guidance(root: Path, matrix: dict, agent: str | None, platform: str) -> list[dict]:
    """Supply only NASQO-authored decisions. Never fetch or execute a source."""
    rows = [r for r in read_json(root, SOURCES)["sources"] if r.get("kind") == "performance-reference"]
    routes = matrix.get("performanceSupport", {})
    require(len(rows) == len(PERFORMANCE) and {r["id"] for r in rows} == set(routes) == PERFORMANCE,
            "missing, unreviewed or duplicate performance reference")
    guidance = []
    for row in rows:
        route = routes[row["id"]]
        owners = route["agents"]
        require(route["platform"] in ("web", "android", "both") and
                len(set(owners)) == len(owners) and set(owners) <= set(matrix["agents"]) and
                {"AUDIT-05", "AUDIT-06"} <= set(owners), "invalid performance route")
        require(row["verified"] == "REVIEWED_REFERENCE_ONLY" and
                row["license"] in ("MIT", "Apache-2.0") and
                re.fullmatch(r"[a-f0-9]{40}", row["version"]) and
                all(re.fullmatch(r"[a-f0-9]{64}", row[key]) for key in ("sha256", "licenseSha256")) and
                all(f"/blob/{row['version']}/" in row[key] for key in ("upstream", "licenseUrl")) and
                row["decision"].strip() and row["limits"].strip(), "unverified performance guidance")
        if agent in owners and (platform == "both" or route["platform"] in (platform, "both")):
            guidance.append({k: row[k] for k in ("id", "version", "sha256", "decision", "limits")})
    return guidance

def validate_package(root: Path) -> tuple[dict, dict]:
    matrix, reg = read_json(root, ACTIVATION), read_json(root, REGISTRY)
    roles = reg.get("roles")
    require(matrix.get("schemaVersion") == 1 and isinstance(roles, list),
            "unexpected activation schema")
    ids = [r.get("id") for r in roles]
    slugs = [r.get("name") for r in roles]
    require(len(ids) == len(slugs) == 10 and len(set(ids)) == len(set(slugs)) == 10,
            "canonical registry contains missing or duplicate roles")
    require(len(set(r["path"] for r in roles)) == 10, "duplicate canonical skill path")
    require(len(matrix["taskRoutes"]) == len(roles) and
            {d.get("id") for d in matrix["taskRoutes"].values()} == set(ids),
            "each canonical role requires exactly one representative task")
    expected_ids = set(ids)
    for role in roles:
        slug = role["name"]
        require(bool(ROLE_NAME.fullmatch(slug)), "unsafe skill name")
        require(role["path"] == f".agents/skills/{slug}/SKILL.md",
                "noncanonical skill location")
        content = restricted_path(root, role["path"]).read_text(encoding="utf-8")
        require(content.startswith("---\n"), "skill lacks frontmatter")
        fields = content.split("---\n", 2)
        require(len(fields) == 3 and "name: " + slug in fields[1].splitlines(),
                "skill name differs from registry")
        desc = [s for s in fields[1].splitlines() if s.startswith("description: ")]
        require(len(desc) == 1 and desc[0].strip() != "description:",
                "skill description missing")
        require(not verify_local_references(root, content),
                "skill links to missing source: " + slug + ": " +
                ",".join(verify_local_references(root, content)))
    for task, details in matrix["taskRoutes"].items():
        require(details.get("id") in expected_ids and
                isinstance(task, str) and bool(ROLE_NAME.fullmatch(task)),
                "task maps to unknown or unsafe canonical role")
        restricted_path(root, details["sourcePath"])
        require(details["positiveAcceptance"] and details["negativeGuard"],
                "task lacks a positive/negative oracle")
    for agent, details in matrix["agents"].items():
        require(re.fullmatch(r"AUDIT-0[1-6]", agent) is not None,
                "unexpected agent identifier")
        require(details["primary"] and set(details["primary"]) <= expected_ids,
                "agent references unknown role")
        for slug in details["supporting"]:
            require(ROLE_NAME.fullmatch(slug) is not None and
                    slug in matrix["dependencies"]["uiSupportPaths"],
                    "unverified UI skill reference")
            restricted_path(root, matrix["dependencies"]["uiSupportPaths"][slug])
    require(len(matrix["agents"]) == 6, "six audit assignments required")
    for rel in HEADER:
        restricted_path(root, rel)
    require(matrix["source"]["verifiedBaseSha"].isalnum() and
            len(matrix["source"]["verifiedBaseSha"]) == 40,
            "source baseline is not pinned")
    require(matrix["activationContract"]["autoDiscovery"] == "UNVERIFIED_PER_PROVIDER",
            "auto-discovery cannot be invented")
    return matrix, reg

def selection(root: Path, agent: str | None = None, tasks: list[str] | None = None,
              verify_all: bool = False, platform: str = "both") -> dict:
    matrix, reg = validate_package(root)
    require(platform in ("web", "android", "both"), "unsupported platform")
    guidance = performance_guidance(root, matrix, agent, platform)
    require(bool(agent or tasks or verify_all), "select agent, task or verify-all explicitly")
    require(not (verify_all and (agent or tasks)), "cannot mix verify-all with agent/task")
    if agent is not None:
        require(agent in matrix["agents"], "unknown AUDIT agent")
    for task in tasks or []:
        require(task in matrix["taskRoutes"], "unknown skill task: " + task)
    role_order = [r["id"] for r in reg["roles"]]
    selected = set(role_order if verify_all else [])
    if agent:
        selected.update(matrix["agents"][agent]["primary"])
    for task in tasks or []:
        selected.add(matrix["taskRoutes"][task]["id"])
    # Cross-domain prerequisites: the baseline domain contract is always loaded,
    # then focused capabilities; full product and release have explicit deps.
    if not verify_all:
        selected.add(matrix["dependencies"]["baselineDomain"])
        if "FULL-QA" in selected:
            selected.update(matrix["dependencies"]["fullProductRequires"])
        if "RELEASE" in selected:
            selected.update(matrix["dependencies"]["releaseRequires"])
            if "FULL-QA" in selected:
                selected.update(matrix["dependencies"]["fullProductRequires"])
    chosen = [r for r in reg["roles"] if r["id"] in selected]
    require(all(r["id"] in role_order for r in chosen), "unrecognized role")
    supporting = []
    if agent:
        for name in matrix["agents"][agent]["supporting"]:
            if platform == "web" and "flutter" in name:
                continue
            if platform == "android" and "react" in name:
                continue
            supporting.append(matrix["dependencies"]["uiSupportPaths"][name])
    supporting = sorted(set(supporting))
    ordered = list(HEADER) + [r["path"] for r in chosen] + supporting
    require(len(ordered) == len(set(ordered)), "duplicate instruction loading")
    documents = load_documents(root, ordered)
    try:
        current = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root,
                                 capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        current = "UNVERIFIED_LOCAL_TREE"
    return {
        "sourceHead": current,
        "governanceBaseSha": matrix["source"]["verifiedBaseSha"],
        "agent": agent,
        "tasks": tasks or [],
        "platform": platform,
        "performanceGuidance": guidance,
        "selectedRoleIDs": [r["id"] for r in chosen],
        "documentPaths": ordered,
        "documents": documents,
        "explicitInstructionsLoaded": len(documents),
        "providerAutoDiscoveryVerified": False,
        "agentFollowedInstructionsVerified": False,
        "productAcceptance": "NOT_INFERRED",
    }

def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", type=Path, default=ROOT)
    p.add_argument("--agent")
    p.add_argument("--task", action="append", default=[])
    p.add_argument("--verify-all", action="store_true")
    p.add_argument("--platform", choices=("web", "android", "both"), default="both")
    p.add_argument("--format", choices=("text", "json"), default="text")
    args = p.parse_args()
    try:
        result = selection(args.root, agent=args.agent, tasks=args.task,
                           verify_all=args.verify_all, platform=args.platform)
        if args.format == "json":
            # A receipt does NOT deliver the instructions to an agent.
            print(json.dumps({k:v for k,v in result.items() if k not in ("documents", "performanceGuidance")} |
                             {"performanceReferences": [{k:g[k] for k in ("id","version","sha256")}
                                                        for g in result["performanceGuidance"]]} |
                             {"manifest": [{k:d[k] for k in ("path","bytes","sha256")}
                                           for d in result["documents"]],
                              "instructionTextEmitted": False},
                             ensure_ascii=False, indent=2))
        else:
            print(f"NASQO EXPLICIT REPOSITORY SKILL LOAD: source {result['sourceHead']}")
            for document in result["documents"]:
                print(f"===== BEGIN FILE {document['path']} [sha256:{document['sha256']}] =====")
                print(document["content"])
                print(f"===== END FILE {document['path']} =====")
            for item in result["performanceGuidance"]:
                print(f"NASQO guidance {item['id']} @ {item['version']}")
                print(item["decision"], item["limits"])
            print("END LOAD — this only supplies full instructions; the agent must apply "
                  "them and execute tests before claiming task effectiveness.")
    except (ActivationContractError, OSError, KeyError, TypeError, ValueError) as error:
        p.exit(2, "ERP skill activation BLOCKED: " + str(error) + "\n")

if __name__ == "__main__":
    main()
