"""Reproducible, source-only, unsigned XPI. Run from the repository root."""
from pathlib import Path
import hashlib
import json
import zipfile

src = Path('src')
manifest = json.loads((src/'manifest.json').read_text())
assert manifest['version'] == json.loads(Path('package.json').read_text())['version']
assert manifest['browser_specific_settings']['gecko']['id'] == 'usable-multi-account-containers@goldrobot'
assert manifest['incognito'] == 'not_allowed'
paths = set('''manifest.json background.html guard.js background.js settings.js menus.js events.js
routing.js network.js navigation.js transfers.js sync.js shared.js sync-store.js sync-apply.js ui/sync.js
firefox-import.js ui/firefox-import.js domain-rules.js suffixes.js ui/domain-rules.js
ui/options.html ui/options.js ui/model.js ui/common.js
ui/popup.html ui/popup.js ui/style.css ui/mark.svg'''.split())
assert paths == {p.relative_to(src).as_posix() for p in src.rglob('*') if p.is_file()}
Path('dist').mkdir(exist_ok=True)
output = Path('dist') / ('umac-' + manifest['version'] + '.xpi')
with zipfile.ZipFile(output, 'w') as archive:
    for name in sorted(paths):
        assert not (src/name).is_symlink()
        data = (src/name).read_text(encoding='utf-8').encode()
        info = zipfile.ZipInfo(name)
        info.external_attr = 0o100644 << 16
        archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
with zipfile.ZipFile(output) as archive:
    assert archive.testzip() is None and set(archive.namelist()) == paths
print('UNSIGNED', output, hashlib.sha256(output.read_bytes()).hexdigest())
