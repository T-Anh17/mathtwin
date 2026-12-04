"""Audit every final image/label/provenance locally; output only aggregate counts."""
from collections import Counter
import importlib.util
import hashlib
import json
from pathlib import Path
import re
import sys
from PIL import Image

sys.dont_write_bytecode = True
here = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('prepare_data', here / 'prepare-data.py')
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)
root = Path('D:/work_place/mathtwin-train/data/lo-8.2').resolve()
manifest = json.loads((root / 'manifest.json').read_text('utf-8'))
split = json.loads((here / 'split.json').read_text('utf-8'))
vocab_file = root.parent.parent / 'original' / 'vocab.txt'
vocab = set(vocab_file.read_text('utf-8').splitlines()[3:])
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
assert digest(vocab_file) == manifest['vocabSha256']
assert digest(here / 'split.json') == manifest['splitSha256']
assert digest(here / 'data-manifest.json') == digest(root / 'manifest.json')
for filename, expected in manifest['scriptSha256'].items():
    assert digest(here / filename) == expected
assert manifest['arrowPolicy'] == 'ascii'
assert manifest['arrowMappings'] == policy.ARROW_LABELS
for filename, field in [('train.jsonl', 'trainJsonlSha256'), ('crops.jsonl', 'cropsJsonlSha256'), ('corpus.jsonl', 'corpusJsonlSha256')]:
    assert digest(root / filename) == manifest[field]
rows = [json.loads(line) for line in (root / 'train.jsonl').read_text('utf-8').splitlines()]
assert len({row['id'] for row in rows}) == len(rows)
raw = {row['id']: row for row in [json.loads(line) for line in (root / 'crops.jsonl').read_text('utf-8').splitlines()]}
exclusions = {row['id'] for row in manifest['visualAudit']['excluded']}
counts = Counter()
for row in rows:
    assert row['split'] == 'train' and 6 <= len(row['text']) <= 126 and not set(row['text']) - vocab
    original, label, unknown = policy.normalize_label(row['originalText'], vocab, 'ascii')
    assert row['originalText'] == original and row['text'] == label and not unknown
    if row['source'] == 'real' or row.get('origin') == 'real':
        assert row['pair'] in split['trainDev'] and row['pair'] not in split['valDev']
    if row['source'] in ['real', 'generated']:
        assert row['parent'] in raw
        assert row['parent'] not in exclusions
        parent = raw[row['parent']]
        assert all(row[key] == parent[key] for key in ['pair', 'page', 'truth', 'source'])
        assert row['originalText'] == parent['text']
    if row.get('origin') == 'sgk-dev':
        assert row['textbook'] in manifest['cropSummary']['sgkDev']
    image = root / row['image']
    assert image.resolve().parent == root / 'images'
    assert digest(image) == row['sha256']
    with Image.open(image) as opened:
        assert opened.mode == 'RGB' and opened.size == (row['width'], 32) and 32 <= opened.width <= 2051
        opened.verify()
    counts[row['source']] += 1
assert dict(counts) == manifest['sources'] and len(rows) == manifest['total']
# Every formerly unsupported arrow crop must return if it passes the unchanged gates.
expected_parents = set()
for parent in raw.values():
    _, label, unknown = policy.normalize_label(parent['text'], vocab, 'ascii')
    if parent['id'] not in exclusions and not unknown and 6 <= len(label) <= 126:
        expected_parents.add(parent['id'])
assert {row['parent'] for row in rows if row['variant'] == 'original'} == expected_parents
synthetic = [row for row in rows if row['source'] == 'synthetic']
coverage = {char: sum(char in row['originalText'] for row in synthetic) for char in '=+→(),'}
coverage['multiDigit'] = sum(any(len(token) > 1 for token in re.findall(r'\d+', row['text'])) for row in synthetic)
coverage['v1'] = sum('v1' in row['text'] for row in synthetic)
coverage['dijkstraTable'] = sum('|' in row['text'] and '(' in row['text'] for row in synthetic)
coverage['upperLowerLabels'] = sum('d(A)' in row['text'] and 'd(b)' in row['text'] for row in synthetic)
assert coverage == manifest['coverage'] and all(coverage.values()) and coverage['→'] >= 150
assert manifest['syntheticArrowSymbols'] == {symbol: sum(symbol in row['originalText'] for row in synthetic) for symbol in policy.ARROW_LABELS}
assert manifest['arrowLinesBySource'] == {source: sum(any(symbol in row['originalText'] for symbol in policy.ARROW_LABELS) for row in rows if row['source'] == source) for source in counts}
assert manifest['addedArrowTemplates'] == dict(Counter(row['arrowTemplate'] for row in synthetic if 'arrowTemplate' in row))
assert all(manifest['addedArrowTemplates'].get(kind, 0) >= 50 for kind in ['path', 'dijkstra', 'nearest'])
samples = here.parent.parent / '.ai' / 'train-h' / 'samples'
selected = [json.loads(line) for line in (samples / 'labels.jsonl').read_text('utf-8').splitlines()]
assert len(selected) == 30 and Counter(row['source'] for row in selected) == {'real': 10, 'generated': 10, 'synthetic': 10}
by_id = {row['id']: row for row in rows}
for index, row in enumerate(selected):
    assert by_id[row['id']] == row
    assert digest(samples / f'{index+1:02}-{row["source"]}.png') == row['sha256']
manifest['complete'] = True
serialized = json.dumps(manifest, ensure_ascii=False, indent=2) + '\n'
(root / 'manifest.json').write_text(serialized, 'utf-8')
(here / 'data-manifest.json').write_text(serialized, 'utf-8')
print(json.dumps({'verified': len(rows), 'sources': counts, 'samples': len(selected), 'valDevInTrain': 0, 'readyForTraining': manifest['complete']}))
