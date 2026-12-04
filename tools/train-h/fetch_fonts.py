"""Fetch only the pinned public fonts/licenses; never transmit local data."""
import hashlib
import json
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen


def fetch(root):
    manifest = json.loads(Path(__file__).with_name('fonts.json').read_text('utf-8'))
    for font in manifest['families']:
        for name, expected in [(font['file'], font['sha256']), ('OFL.txt', font['licenseSha256'])]:
            path = root / 'fonts' / font['family'] / name
            data = path.read_bytes() if path.exists() else urlopen(
                f"https://raw.githubusercontent.com/google/fonts/{manifest['revision']}/ofl/{font['family']}/{quote(name)}", timeout=60).read()
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError('Font/license integrity failure')
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    return manifest


if __name__ == '__main__':
    import os
    root = Path(os.environ.get('MATHTWIN_TRAIN_ROOT', 'D:/work_place/mathtwin-train')).resolve()
    if root != Path('D:/work_place/mathtwin-train').resolve():
        raise ValueError('Use the approved training root')
    print(json.dumps(fetch(root)))
