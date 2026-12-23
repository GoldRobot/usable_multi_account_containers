"""Offline checks for version gates, payload comparison and Firefox release metadata."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from tools import release


class ReleaseTests(unittest.TestCase):
    def test_numeric_version_order(self):
        release.check_new("v0.1.10", ["v0.1.9", "v0.1.0"])
        for old in ("v0.1.10", "v0.1.11", "v1.0.0"):
            with self.assertRaises(ValueError):
                release.check_new("v0.1.10", [old])

    def test_reject_ambiguous_tags(self):
        for tag in ("v01.1.0", "0.1.0", "v0.1", "v0.1.1-beta", "v0.1.65536", "v1.2.3/extra"):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                release.parse_tag(tag)

    def test_release_build_preserves_development_files(self):
        paths = [Path("src/manifest.json"), Path("package.json")]
        before = [p.read_bytes() for p in paths]
        version = json.loads(before[0])["version"]
        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "DIST", Path(tmp)), \
                patch.object(release, "output"):
            release.build("v" + version)
            directory = Path(tmp)/"candidate"
            files = release.package(directory/f"umac-{version}.xpi")
            self.assertEqual(len(files), len(list(p for p in Path("src").rglob("*") if p.is_file())))
            self.assertEqual(json.loads(files["manifest.json"])["browser_specific_settings"]["gecko"]
                             ["update_url"], release.UPDATE_URL)
            self.assertTrue(all((directory/"src"/name).read_bytes() == value
                                for name, value in files.items()))
        self.assertEqual(before, [p.read_bytes() for p in paths])

    def fixture(self, folder, marker=True, change=False):
        # A ZIP marker only tests file selection. The browser independently checks signatures.
        gecko = {"id": release.ADDON_ID, "strict_min_version": "162.0", "update_url": release.UPDATE_URL}
        manifest = {"version": "0.1.1", "browser_specific_settings": {"gecko": gecko}}
        for subdir in ["candidate", "signed"]:
            (folder/subdir).mkdir()
            with zipfile.ZipFile(folder/subdir/"umac-0.1.1.xpi", "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("code.js", "changed" if change and subdir == "signed" else "test")
                if marker and subdir == "signed":
                    archive.writestr("META-INF/cose.sig", "unit-test placeholder")

    def test_feed_uses_versioned_link_and_download_digest(self):
        with tempfile.TemporaryDirectory() as td, patch.object(release, "DIST", Path(td)), \
                patch.object(release, "output"):
            self.fixture(Path(td))
            release.bundle("v0.1.1")
            out = Path(td)/"release"
            xpi = (out/"umac-0.1.1.xpi").read_bytes()
            feed = release.data(out/"updates.json")
            item, = feed["addons"][release.ADDON_ID]["updates"]
            self.assertEqual(item["version"], "0.1.1")
            self.assertEqual(item["update_link"], release.RELEASES + "/download/v0.1.1/umac-0.1.1.xpi")
            self.assertEqual(item["applications"]["gecko"]["strict_min_version"], "162.0")
            self.assertEqual(item["update_hash"], "sha256:" + hashlib.sha256(xpi).hexdigest())
            self.assertEqual(xpi, (Path(td)/"signed/umac-0.1.1.xpi").read_bytes())

    def test_manifest_reserialization_keeps_equivalent_json_only(self):
        before = {"manifest.json": b'{"b":true, "a":{"label":"A","list":[1,2]}}', "x.js": b"unchanged"}
        after = {**before, "manifest.json": b' { "a" : {"list":[1,2],"label":"A"}, "b": true }  '}
        release.compare_payload(before, after)
        for different in (b'{"b":1,"a":{"label":"A","list":[1,2]}}',
                          b'{"b":true,"a":{"label":"A","list":[2,1]}}',
                          b'{"b":true,"a":{"label":"X","label":"A","list":[1,2]}}',
                          b'{"b":true,"a":{"label":"A","list":[1,2]},"new":null}',
                          b'{"b":true}', b'{'):
            with self.subTest(different=different), self.assertRaises(ValueError):
                release.compare_payload(before, {**after, "manifest.json": different})
        for altered in ({**after, "x.js": b"unchanged "}, {**after, "extra.js": b""},
                        {"manifest.json": before["manifest.json"]}):
            with self.assertRaises(ValueError):
                release.compare_payload(before, altered)

    def test_unsigned_or_changed_payload_cannot_create_a_feed(self):
        for marker, changed in [(False, False), (True, True)]:
            with tempfile.TemporaryDirectory() as td, patch.object(release, "DIST", Path(td)):
                self.fixture(Path(td), marker, changed)
                with self.assertRaises(ValueError):
                    release.bundle("v0.1.1")
                self.assertFalse((Path(td)/"release").exists())
