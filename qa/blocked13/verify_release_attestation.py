#!/usr/bin/env python3
"""Bind existing NASQO release preflight + verified manifest to audited APK evidence.

Read-only: no signing, APK production, installation, or publication. All input JSON
and ZIP content is external, SHA-pinned evidence. This does NOT approve an upgrade.
"""
import argparse
import hashlib
import io
import json
import re
from pathlib import Path
from zipfile import ZipFile

CODES = (1138, 1141, 1170, 1187, 1199)
RELEASE_TAG_ALIASES = {"android-preview-v1138": 1138, "android-preview-v1141": 1141}
PACKAGE = "com.indexesstore.nasqo_pro_erp"
APK_AUDIT_RUN = 49000133317
APK_AUDIT_ARTIFACT = 16627651583
APK_AUDIT_ZIP_SHA256 = "4bb8fc4273d7598701f5d05fea1af4e80c4e9744716d2a419424ebc7c2430b33"
HEX64 = re.compile(r"[a-f0-9]{64}\Z")
TAG = re.compile(r"android-(?:preview-)?v([1-9][0-9]*)\Z")
CERT = r"^V2 Signer: certificate SHA-256 digest: ([0-9a-fA-F]{64})$"


def ensure(condition, message):
    if not condition:
        raise AssertionError(message)


def single_match(pattern, text, message):
    matches = re.findall(pattern, text, re.MULTILINE)
    ensure(len(matches) == 1, message)
    return matches[0]


def verify_signer(text, expected):
    ensure("Verifies" in text.splitlines(), "Signature verification success marker missing")
    ensure("Verified using v2 scheme (APK Signature Scheme v2): true" in text,
           "APK v2 signature not verified")
    ensure("Number of signers: 1" in text.splitlines(), "Expected exactly one APK signer")
    ensure("DOES NOT VERIFY" not in text and "ERROR:" not in text, "Signer verification reported error")
    got = single_match(CERT, text, "Missing, malformed or ambiguous V2 signer certificate digest").lower()
    ensure(got == expected, "Wrong signer certificate fingerprint")
    return got


def parse_package(badging):
    first = badging.strip().splitlines()[0]
    name = single_match(r"(?:^|\s)name='([^']+)'", first, "Invalid aapt package")
    code = single_match(r"versionCode='([0-9]+)'", first, "Invalid aapt versionCode")
    ensure(first.startswith("package:"), "Missing package badging")
    return name, int(code)


def verify_evidence_files(z):
    manifest = z.read("EVIDENCE-SHA256SUMS").decode("utf-8").strip().splitlines()
    checked = set()
    for line in manifest:
        m = re.fullmatch(r"([a-f0-9]{64})\s+evidence/([^\s/]+)", line)
        ensure(m is not None, "Invalid audit checksum manifest line")
        digest, name = m.groups()
        ensure(name not in checked, "Duplicate audit file digest record")
        ensure(name in z.namelist(), "Missing audited file: " + name)
        ensure(hashlib.sha256(z.read(name)).hexdigest() == digest,
               "Corrupted internal audit file: " + name)
        checked.add(name)
    must = {"apk-hashes.txt", "verified-baselines.tsv", "toolchain.txt"}
    must |= {f"{code}-{suffix}.txt" for code in CODES for suffix in ("package", "signer")}
    ensure(checked == must, "Missing or unexpected audit checksums")
    return sorted(checked)


def parse_rows(z, expected_signer):
    audit_hashes = {}
    for line in z.read("apk-hashes.txt").decode().strip().splitlines():
        cols = line.split("|")
        ensure(len(cols) == 4, "Malformed APK hashes line")
        tag, code, apk, digest = cols
        ensure(tag not in audit_hashes, "Duplicate audit tag")
        ensure(code.isdecimal() and HEX64.fullmatch(digest), "Malformed audit digest or code")
        audit_hashes[tag] = (int(code), apk, digest)
    signers = {}
    for line in z.read("verified-baselines.tsv").decode().strip().splitlines():
        cols = line.split("|")
        ensure(len(cols) == 3 and cols[0].isdecimal(), "Malformed audited TSV")
        code, status, fingerprint = cols
        code = int(code)
        ensure(status == "VALIDATED" and code not in signers and
               fingerprint == expected_signer, "Unverified, duplicate or inconsistent signer TSV")
        signers[code] = fingerprint
    ensure(set(signers) == set(CODES), "Missing mandatory signer evidence")
    ensure(len(audit_hashes) == len(CODES), "Missing mandatory APK hash evidence")
    return audit_hashes, signers


def verify(preflight, verified, artifact_bytes, releases, artifact_sha256=APK_AUDIT_ZIP_SHA256):
    ensure(HEX64.fullmatch(artifact_sha256) is not None, "Invalid audit ZIP pin")
    ensure(hashlib.sha256(artifact_bytes).hexdigest() == artifact_sha256,
           "Artifact ZIP SHA-256 mismatch")
    ensure(preflight.get("packageName") == PACKAGE and verified.get("packageName") == PACKAGE,
           "Incompatible application identity")
    ensure(verified.get("sourcePreflightFile") ==
           "qa/master-takeover/release-baselines-preflight.json", "Wrong preflight reference")
    ensure(verified.get("binaryVerification", {}).get("runId") == APK_AUDIT_RUN
           and verified["binaryVerification"].get("artifactId") == APK_AUDIT_ARTIFACT
           and verified["binaryVerification"].get("result") == "PASS",
           "Verified manifest lacks exact audited source")
    ensure(verified.get("currentApplicationCandidate") == preflight.get("candidateSha"),
           "Release metadata and verified manifest candidate mismatch")
    ensure(verified.get("currentSignedCandidateVerified") is False
           and verified.get("currentSignedInPlaceUpgradeTested") is False
           and verified.get("independentProductionAcceptance") is False,
           "Historical audit cannot claim signed/current production acceptance")
    cert_pin = preflight.get("releaseGateExpectedCertificateFingerprint")
    ensure(isinstance(cert_pin, str) and HEX64.fullmatch(cert_pin) and
           verified.get("expectedSignerSha256") == cert_pin,
           "Unverified or mismatched release certificate pin")
    originals = preflight.get("baselines")
    verified_rows = verified.get("verifiedBaselines")
    ensure(type(originals) is list and type(verified_rows) is list
           and len(originals) == len(verified_rows) == len(CODES)
           and verified.get("baselineCount") == len(CODES),
           "Incomplete baseline matrix")
    ensure(type(releases) is list and len(releases) == len(CODES) + len(RELEASE_TAG_ALIASES),
           "Incomplete live GitHub Releases snapshot")
    by_code = {row.get("versionCodeFromTag"): row for row in originals}
    by_verified = {row.get("versionCode"): row for row in verified_rows}
    by_tag = {row.get("tag_name"): row for row in releases}
    ensure(set(by_code) == set(by_verified) == set(CODES) and
           len(by_code) == len(originals) and len(by_verified) == len(verified_rows)
           and len(by_tag) == len(releases), "Duplicate or missing baseline identity")
    results = []
    used_ids = set()
    used_tags = set()
    with ZipFile(io.BytesIO(artifact_bytes)) as z:
        verified_files = verify_evidence_files(z)
        audit_hashes, signers = parse_rows(z, cert_pin)
        for code in CODES:
            original = by_code[code]
            row = by_verified[code]
            tag = original.get("tag")
            ensure(isinstance(tag, str) and TAG.fullmatch(tag) and
                   int(TAG.fullmatch(tag).group(1)) == code,
                   "Release tag cannot be mapped to versionCode")
            ensure(tag not in used_tags and tag in by_tag, "Missing mandatory release tag")
            used_tags.add(tag)
            live = by_tag[tag]
            ensure(original.get("releaseId") == live.get("id") and
                   original.get("sourceRef") == live.get("target_commitish")
                   and isinstance(original.get("sourceRef"), str)
                   and re.fullmatch(r"[a-f0-9]{40}", original["sourceRef"]),
                   "Release/source reference mismatch")
            ensure(row.get("tag") == tag and row.get("versionCode") == code and
                   row.get("assetId") == original.get("apkAssetId") and
                   row.get("apkName") == original.get("apkAssetName"),
                   "Verified baseline differs from preflight")
            sha = original.get("sha256FromReleaseMetadata")
            ensure(isinstance(sha, str) and HEX64.fullmatch(sha) and row.get("sha256") == sha,
                   "Baseline APK digest mismatch")
            ensure(all(row.get(key) is True for key in (
                "binaryHashMatch", "aaptApplicationIdMatch", "aaptVersionCodeMatch",
                "apksignerCertificateMatchesPinnedFingerprint")),
                "Verified manifest is missing actual APK acceptance")
            audit = audit_hashes.get(tag)
            ensure(audit == (code, row["apkName"], sha), "APK hash table mismatch")
            ensure(signers.get(code) == cert_pin, "Signer TSV mismatch")
            package, badging_code = parse_package(z.read(f"{code}-package.txt").decode())
            ensure(package == PACKAGE and badging_code == code,
                   "Audited APK package/version mismatch")
            signer = verify_signer(z.read(f"{code}-signer.txt").decode(), cert_pin)
            assets = [x for x in live.get("assets", []) if x.get("name", "").endswith(".apk")]
            matches = [x for x in assets if x.get("id") == row["assetId"]]
            ensure(len(matches) == 1 and matches[0].get("name") == row["apkName"]
                   and matches[0].get("size") == original.get("apkSize")
                   and matches[0].get("digest") == "sha256:" + sha,
                   "GitHub Release original asset ID/name/bytes/digest mismatch")
            ensure(all(x.get("size") == original.get("apkSize")
                       and x.get("digest") == "sha256:" + sha for x in assets),
                   "Inconsistent APK alias within a release")
            for asset in assets:
                asset_id = asset.get("id")
                ensure(type(asset_id) is int and asset_id not in used_ids,
                       "Duplicate or ambiguous release asset ID")
                used_ids.add(asset_id)
            results.append({
                "tag": tag, "versionCode": code, "releaseId": live["id"],
                "sourceRef": original["sourceRef"], "packageName": package,
                "apkAssetId": row["assetId"], "apkName": row["apkName"],
                "apkSize": original["apkSize"], "apkSha256": sha,
                "signerCertificateSha256": signer,
                "verifiedAliases": [{"id": a["id"], "name": a["name"],
                                     "digest": a["digest"]} for a in assets if a["id"] != row["assetId"]],
                "releaseTagAliases": [],
                "status": "HISTORICAL_APK_IDENTITY_VERIFIED",
            })
    canonical_tags = {r["tag"] for r in results}
    ensure(set(by_tag) == canonical_tags | set(RELEASE_TAG_ALIASES),
           "Unexpected or missing live release tags")
    for alias_tag, code in RELEASE_TAG_ALIASES.items():
        alias = by_tag[alias_tag]
        canonical = next(r for r in results if r["versionCode"] == code)
        ensure(alias.get("target_commitish") == canonical["sourceRef"]
               and alias.get("prerelease") is True and alias.get("draft") is False
               and type(alias.get("id")) is int
               and alias.get("id") != canonical["releaseId"],
               "Release alias source or publication identity mismatch")
        apk_assets = [a for a in alias.get("assets", []) if a.get("name", "").endswith(".apk")]
        ensure(len(apk_assets) == 1 and
               apk_assets[0].get("name") == canonical["apkName"] and
               apk_assets[0].get("size") == canonical["apkSize"] and
               apk_assets[0].get("digest") == "sha256:" + canonical["apkSha256"],
               "Release alias APK bytes/name/digest mismatch")
        alias_id = apk_assets[0].get("id")
        ensure(type(alias_id) is int and alias_id not in used_ids,
               "Release alias asset identity collision")
        used_ids.add(alias_id)
        canonical["releaseTagAliases"].append({
            "tag": alias_tag, "releaseId": alias["id"], "apkAssetId": alias_id,
            "apkSha256": canonical["apkSha256"],
        })
    ensure(len(results) == len(CODES) and len(verified_files) == 13,
           "Baseline audit incomplete")
    return {
        "schemaVersion": 1,
        "candidateSha": verified["currentApplicationCandidate"],
        "auditRunId": APK_AUDIT_RUN, "auditArtifactId": APK_AUDIT_ARTIFACT,
        "auditZipSha256": artifact_sha256,
        "packageName": PACKAGE, "certificateFingerprint": cert_pin,
        "historicalBaselines": results,
        "historicalVerifiedCount": len(results),
        "verifiedAuditFilesCount": len(verified_files),
        "releaseTagAliasesVerified": len(RELEASE_TAG_ALIASES),
        "technicalGates": {
            "GATE-01": "VERIFIED_HISTORICAL_TAGS_ASSETS_ALIASES",
            "GATE-02": "VERIFIED_FIVE_HISTORICAL_BASELINES",
            "GATE-03": "VERIFIED_HISTORICAL_APK_AND_EVIDENCE_HASHES",
            "GATE-05": "VERIFIED_HISTORICAL_PACKAGE_AND_VERSION_SEQUENCING",
            "GATE-06": "VERIFIED_HISTORICAL_SINGLE_CERTIFICATE",
        },
        "currentSignedCandidateVerified": False,
        "currentSignedUpgradeAccepted": False,
        "independentProductionAcceptance": False,
        "publicationAuthorized": False,
        "productionDecision": "NO-GO",
    }


def main():
    parser = argparse.ArgumentParser()
    for arg in ("preflight", "verified", "audit", "releases", "output"):
        parser.add_argument("--" + arg, required=True)
    args = parser.parse_args()
    source = [json.loads(Path(getattr(args, arg)).read_text(encoding="utf-8"))
              for arg in ("preflight", "verified", "releases")]
    result = verify(source[0], source[1], Path(args.audit).read_bytes(), source[2])
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"VERIFIED_HISTORICAL_BASELINES=5; HISTORICAL_SIGNATURES=5; APK_ALIASES_CHECKED={sum(len(r['verifiedAliases']) for r in result['historicalBaselines'])}")
    print(f"RELEASE_TAG_ALIASES_VERIFIED={result['releaseTagAliasesVerified']}")
    print("CURRENT_SIGNED_UPGRADE_ACCEPTED=false; PRODUCTION=NO-GO")


if __name__ == "__main__":
    main()
