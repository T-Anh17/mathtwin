"""Download public, pinned original weights only; never reads or uploads data."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import urllib.request

ROOT = Path(os.environ.get('MATHTWIN_TRAIN_ROOT', r'D:\work_place\mathtwin-train'))
REVISION = 'f1973b930f907c378f6e3152ce9d8658724b228a'
REPOSITORY = 'vudang449/vietocr-vietnamese-handwriting'
CHECKPOINT = {
    'filename': 'best_ep11.pth', 'bytes': 151785927,
    'sha256': 'f73bc43c152f882a7de3adc38be93901070ecc4b1bbf6ffa02440fd0906fa3ff',
    'url': f'https://huggingface.co/{REPOSITORY}/resolve/{REVISION}/best_ep11.pth',
}


def sha256(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def main():
    if ROOT.resolve().drive.upper() != 'D:':
        raise ValueError('Training files must stay on D:')
    manifest = json.loads((Path(__file__).resolve().parents[1] / 'models/manifest.json').read_text('utf-8'))
    target = ROOT / 'original'
    target.mkdir(parents=True, exist_ok=True)
    entries = [CHECKPOINT] + [entry for entry in manifest['files'] if entry['model'] == 'h']
    for entry in entries:
        path = target / entry['filename']
        if not path.exists() or path.stat().st_size != entry['bytes'] or sha256(path) != entry['sha256']:
            temporary = path.with_suffix(path.suffix + '.part')
            with urllib.request.urlopen(entry['url'], timeout=120) as response, temporary.open('wb') as out:
                shutil.copyfileobj(response, out)
            if temporary.stat().st_size != entry['bytes'] or sha256(temporary) != entry['sha256']:
                raise ValueError(f"Size/hash mismatch: {entry['filename']}")
            temporary.replace(path)
        print(json.dumps({'filename': path.name, 'bytes': path.stat().st_size, 'sha256': sha256(path)}), flush=True)
    (target / 'provenance.json').write_text(json.dumps({'repository': REPOSITORY, 'revision': REVISION, 'files': entries}, indent=2), 'utf-8')


if __name__ == '__main__':
    main()
