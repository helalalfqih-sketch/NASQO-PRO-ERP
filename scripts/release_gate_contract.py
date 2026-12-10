"""Fail-closed identity and purchase requirements for signed upgrade evidence."""
import re


def baseline_version_code(tag: str) -> int:
    if not isinstance(tag, str):
        raise AssertionError(f"Invalid baseline release tag: {tag!r}")
    match = re.fullmatch(r"android-(?:preview-)?v([1-9][0-9]*)", tag)
    if match is None or int(match.group(1)) < 1138:
        raise AssertionError(f"Invalid baseline release tag: {tag!r}")
    return int(match.group(1))


def validate_matrix_contract(matrix_entries, required_baseline_tags, required_purchase_tags):
    if (not isinstance(required_purchase_tags, (list, tuple))
            or len(required_purchase_tags) != 2
            or not all(isinstance(t, str) for t in required_purchase_tags)
            or not re.fullmatch(r"android-v[1-9][0-9]*", required_purchase_tags[0])
            or not re.fullmatch(r"android-preview-v[1-9][0-9]*", required_purchase_tags[1])):
        raise AssertionError("Missing independently resolved latest stable/prerelease purchase tags")
    mandatory = set(required_baseline_tags) | set(required_purchase_tags)
    covered = set()
    digests = set()
    result = {}
    for entry in matrix_entries:
        tag = entry["baseline_tag"]
        code = baseline_version_code(tag)
        aliases = entry.get("aliases", [])
        if not isinstance(aliases, list):
            raise AssertionError(f"Invalid aliases for {tag}")
        tags = [tag, *aliases]
        for alias in tags:
            if baseline_version_code(alias) != code:
                raise AssertionError(f"Baseline versionCode mismatch for alias {alias} of {tag}")
            if alias in covered:
                raise AssertionError(f"Duplicate baseline tag: {alias}")
            covered.add(alias)
        digest = entry.get("sha256")
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", digest):
            raise AssertionError(f"Missing or malformed baseline APK SHA-256 for {tag}")
        if digest.lower() in digests:
            raise AssertionError(f"Baseline artifact must be deduplicated: {tag}")
        digests.add(digest.lower())
        purchase = bool(set(tags) & set(required_purchase_tags))
        if purchase and entry.get("run_full_acceptance") is not True:
            raise AssertionError(f"Mandatory full purchase acceptance disabled for {tag}")
        result[tag] = (code, digest.lower(), purchase or entry.get("run_full_acceptance") is True)
    if missing := mandatory - covered:
        raise AssertionError(f"Missing mandatory baseline versions: {sorted(missing)}")
    return result


def validate_baseline_evidence(tag, contract, evidence):
    code, digest, _ = contract[tag]
    if evidence.get("baselineTag") != tag or type(evidence.get("oldCode")) is not int or evidence["oldCode"] != code:
        raise AssertionError(f"Baseline versionCode/tag mismatch for {tag}: expected {code}")
    actual = evidence.get("baselineSha256")
    if not isinstance(actual, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", actual) or actual.lower() != digest:
        raise AssertionError(f"Baseline artifact hash mismatch for {tag}")
