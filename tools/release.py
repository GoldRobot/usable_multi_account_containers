"""Build and check UMAC's tag-based Firefox releases. Run from the repository root."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

REPO = "GoldRobot/usable_multi_account_containers"
ADDON_ID = "usable-multi-account-containers@goldrobot"
RELEASES = f"https://github.com/{REPO}/releases"
UPDATE_URL = f"{RELEASES}/latest/download/updates.json"
DIST = Path("dist")
META = {"META-INF/manifest.mf", "META-INF/mozilla.sf", "META-INF/mozilla.rsa",
        "META-INF/cose.manifest", "META-INF/cose.sig"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def parse_tag(tag):
    require(re.fullmatch(r"v(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}", tag),
            f"Expected a stable version tag like v0.1.1, got {tag!r}")
    parts = tuple(map(int, tag[1:].split(".")))
    require(max(parts) <= 65535, "Version component exceeds 65535")
    return parts


def check_new(tag, existing):
    new = parse_tag(tag)
    for old in existing:
        require(new > parse_tag(old), f"{tag} must be higher than existing release {old}")


def data(path):
    return json.loads(Path(path).read_bytes())


def package(path, signed=False):
    with zipfile.ZipFile(path) as z:
        files = [entry for entry in z.infolist() if not entry.is_dir()]
        require(len(files) == len({f.filename for f in files}), "Duplicate XPI file")
        require(sum(f.file_size for f in files) <= 32*1024*1024, "Unexpected XPI size")
        by_name = {f.filename: z.read(f) for f in files}
    extra = by_name.keys() & META
    if signed:
        require("META-INF/mozilla.rsa" in extra or "META-INF/cose.sig" in extra,
                "No Mozilla signature files in the download")
    else:
        require(not extra, "Unexpected signature files in unsigned build")
    # Only Firefox can confirm that the signature is valid.
    return {k: v for k, v in by_name.items() if k not in extra}


def fingerprint(files):
    # Compare expanded file contents across OSes, regardless of DEFLATE implementation.
    checks = {name: hashlib.sha256(value).hexdigest() for name, value in files.items()}
    return hashlib.sha256(json.dumps(checks, sort_keys=True).encode()).hexdigest()


def output(name, value):
    print(name, value)
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as lines:
            print(f"{name}={value}", file=lines)


def build(tag):
    parse_tag(tag)
    version = tag[1:]
    manifest = data("src/manifest.json")
    project = data("package.json")
    gecko = manifest["browser_specific_settings"]["gecko"]
    require(gecko["id"] == ADDON_ID, "Unexpected add-on ID")
    require(gecko.get("update_url", UPDATE_URL) == UPDATE_URL, "Update URL changed")
    require(project["version"] == manifest["version"], "Development versions differ")
    require(parse_tag(tag) >= parse_tag("v" + manifest["version"]), "Tag predates source version")
    gecko["update_url"] = UPDATE_URL
    manifest["version"] = project["version"] = version
    require(not any(p.is_symlink() for p in Path("src").rglob("*")), "Symlink under src")
    DIST.mkdir(exist_ok=True)
    name = f"umac-{version}.xpi"
    # Stage in a temporary directory. Never change the working source or a local dev XPI.
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        shutil.copytree("src", tmp/"src")
        for path, obj in ((tmp/"src/manifest.json", manifest), (tmp/"package.json", project)):
            path.write_bytes((json.dumps(obj, indent=2) + "\n").encode())
        subprocess.run([sys.executable, Path("tools/build.py").resolve()], cwd=tmp, check=True)
        dst = DIST/"candidate"
        dst.mkdir()
        shutil.copyfile(tmp/"dist"/name, dst/name)
    files = package(dst/name)
    for key, content in files.items():
        dest = dst/"src"/key
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)
    output("fingerprint", fingerprint(files))


def update_json(tag, payload, gecko):
    parse_tag(tag)
    version = tag[1:]
    compatibility = {k: gecko[k] for k in ("strict_min_version", "strict_max_version") if k in gecko}
    entry = {"version": version,
             "update_link": f"{RELEASES}/download/{tag}/umac-{version}.xpi",
             "update_hash": "sha256:" + hashlib.sha256(payload).hexdigest(),
             "applications": {"gecko": compatibility}}
    return {"addons": {ADDON_ID: {"updates": [entry]}}}


def manifest_content(raw):
    """AMO can reserialize JSON. Preserve types and reject ambiguous duplicate fields."""
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), "Duplicate manifest key")
        return obj

    value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    require(isinstance(value, dict), "Expected a manifest object")
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def compare_payload(wanted, actual):
    require(wanted.keys() == actual.keys(), "Signed package file list changed")
    for name in sorted(wanted):
        if name != "manifest.json":
            require(wanted[name] == actual[name], f"Signed file changed: {name}")
    require(manifest_content(wanted["manifest.json"]) == manifest_content(actual["manifest.json"]),
            "Signed manifest content changed")
    print("Verified identical manifest data and exact bytes of all other extension files")


def bundle(tag):
    parse_tag(tag)
    downloads = list((DIST/"signed").glob("*.xpi"))
    require(len(downloads) == 1, "Expected one signed XPI from Mozilla")
    signed = downloads[0]
    filename = f"umac-{tag[1:]}.xpi"
    wanted = package(DIST/"candidate"/filename)
    actual = package(signed, signed=True)
    compare_payload(wanted, actual)
    manifest = json.loads(actual["manifest.json"])
    gecko = manifest["browser_specific_settings"]["gecko"]
    require(gecko["id"] == ADDON_ID and manifest["version"] == tag[1:] and
            gecko["update_url"] == UPDATE_URL, "Wrong release identity or feed")
    payload = signed.read_bytes()
    feed = (json.dumps(update_json(tag, payload, gecko), indent=2) + "\n").encode()
    public = DIST/"release"
    public.mkdir()
    (public/filename).write_bytes(payload)
    (public/"updates.json").write_bytes(feed)
    output("xpi_sha", hashlib.sha256(payload).hexdigest())
    output("feed_sha", hashlib.sha256(feed).hexdigest())


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=["check", "build", "bundle"])
    p.add_argument("tag")
    args = p.parse_args()
    if args.action == "check":
        check_new(args.tag, sys.stdin.read().splitlines())
    elif args.action == "build":
        build(args.tag)
    else:
        bundle(args.tag)
