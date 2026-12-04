"""8.2: deterministic local dataset, augmentations and private review samples. No training."""
import argparse
from collections import Counter, defaultdict
import hashlib
import html
import json
import math
import os
from pathlib import Path
import random
import re
import shutil
import sys
import unicodedata

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFont
from fetch_fonts import fetch
from functools import lru_cache

SEED = 8202
HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
VOCAB_HASH = '17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1'
ARROW_LABELS = {'→': '->', '⟶': '->', '⇒': '=>'}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_rows(path):
    return [json.loads(line) for line in path.read_text('utf-8').splitlines() if line]


def write_rows(path, rows):
    path.write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows), 'utf-8')


def normalize_label(text, vocabulary, arrow_policy):
    original = ' '.join(unicodedata.normalize('NFC', text).split())
    label = original
    if arrow_policy == 'ascii':
        for symbol, replacement in ARROW_LABELS.items():
            label = label.replace(symbol, replacement)
    unknown = set(label) - vocabulary
    return original, label, unknown


def assert_train_provenance(row, split):
    if row['source'] == 'real' or row.get('origin') == 'real':
        if row.get('pair') not in split['trainDev'] or row.get('pair') in split['valDev']:
            raise ValueError('Validation/non-train pair attempted to enter dataset')


def augment(image, rng):
    # Bound displacement of long lines, so +/-3 degrees remains a mild augmentation.
    angle_limit = min(3, math.degrees(math.atan(4 / image.width)))
    angle = rng.uniform(-angle_limit, angle_limit)
    xscale, yscale = rng.uniform(.92, 1.08), rng.uniform(.95, 1.05)
    image = image.resize((max(32, round(image.width * xscale)), max(32, round(image.height * yscale))), Image.Resampling.BICUBIC)
    image = image.rotate(angle, Image.Resampling.BICUBIC, expand=True, fillcolor='white')
    contrast = rng.uniform(.85, 1.15)
    image = ImageEnhance.Contrast(image).enhance(contrast)
    values = np.asarray(image, dtype=np.float32)
    noise_sigma = rng.uniform(.5, 2)
    noise = np.random.default_rng(rng.randrange(2**32)).normal(0, noise_sigma, values.shape)
    image = Image.fromarray(np.clip(values + noise, 0, 255).astype(np.uint8))
    width = min(2051, max(32, round(image.width * 32 / image.height)))
    return image.resize((width, 32), Image.Resampling.BILINEAR), {
        'rotation': angle, 'xscale': xscale, 'yscale': yscale, 'contrast': contrast, 'noiseSigma': noise_sigma}


@lru_cache(maxsize=None)
def glyph_supported(font, char):
    if char.isspace():
        return True
    return (font.getmask(char).size, bytes(font.getmask(char))) != (font.getmask('\uffff').size, bytes(font.getmask('\uffff')))


def render(text, font, rng):
    # The arrow is drawn as strokes when the handwriting font lacks its glyph.
    parts = re.split('([→⟶⇒])', text)
    widths = [font.size * (1.2 if part == '⟶' else .8) if part in ARROW_LABELS else font.getlength(part) for part in parts]
    box = font.getbbox('ẤệỡựĐgj')
    width = max(48, math.ceil(sum(widths)) + 24)
    height = max(48, box[3] - min(0, box[1]) + 20)
    paper = tuple(rng.randrange(243, 256) for _ in range(3))
    image = Image.new('RGB', (width, height), paper)
    draw = ImageDraw.Draw(image)
    style = rng.choice(['ruled', 'grid'])
    spacing = rng.randrange(16, 24)
    for y in range(rng.randrange(spacing), height, spacing):
        draw.line((0, y, width, y), fill=(211, 222, 232), width=1)
    if style == 'grid':
        for x in range(rng.randrange(spacing), width, spacing):
            draw.line((x, 0, x, height), fill=(218, 228, 237), width=1)
    ink = rng.choice([(20, 38, 125), (25, 55, 155), (25, 25, 30)])
    x, y = 12, 8 - min(0, box[1])
    for index, part in enumerate(parts):
        if part in ARROW_LABELS:
            ay, end = y + font.size * .52, x + widths[index] - 3
            for offset in [-3, 3] if part == '⇒' else [0]:
                draw.line((x + 3, ay + offset, end - abs(offset), ay + offset), fill=ink, width=2)
            draw.line((end - 7, ay - 5, end, ay, end - 7, ay + 5), fill=ink, width=2)
        else:
            draw.text((x, y), part, font=font, fill=ink)
        x += widths[index]
    # Cancelled content is separately marked and excluded from the target label.
    # It sits in a reserved left margin, never over the target text.
    struck = rng.random() < .06
    if struck:
        margin = 70
        extra = Image.new('RGB', (width + margin, height), paper)
        extra.paste(image, (margin, 0))
        d = ImageDraw.Draw(extra)
        d.text((4, y), '12', font=font, fill=ink)
        d.line((3, y + 10, margin - 5, y + font.size * .8), fill=ink, width=3)
        d.line((4, y + font.size * .75, margin - 6, y + 12), fill=ink, width=2)
        image = extra
    width = min(2051, max(32, round(image.width * 32 / image.height)))
    return image.resize((width, 32), Image.Resampling.LANCZOS), {'paper': style, 'ink': ink, 'struckDistractor': struck}


def domain_templates():
    rows = []
    for i in range(150):
        n, m = 10 + i, 123 + i * 7
        for text in [f'AB + BC = {n} + {m} = {n + m}',
                     f'd(v1) = {n}, d(A) = {m}, d(b) = {n + m}',
                     f'Đường đi A → B → C có độ dài {n + m} (m).',
                     f'{i % 9 + 1} | A | 0(A) | {n}(A) | {m}(B) | -',
                     f'Khoanh B, cập nhật nhãn v1 = {n}, giữ nhãn C = {m}.']:
            rows.append({'text': text, 'origin': 'domain-template'})
    return rows


def arrow_templates():
    rows = []
    for i in range(60):
        arrow = '→' if i < 50 else ('⟶' if i < 55 else '⇒')
        for kind, text in [
            ('path', f'Đường đi A {arrow} B {arrow} C có độ dài {123 + i} (m).'),
            ('dijkstra', f'{i + 1} | A | 0(A) | {12 + i}(A) | A {arrow} B'),
            ('nearest', f'A {arrow} C vì gần nhất, d(A, C) = {12 + i}.')]:
            rows.append({'text': text, 'origin': 'domain-template', 'arrowTemplate': kind})
    return rows


def prepare(root, arrow_policy):
    data = root / 'data' / 'lo-8.2'
    if data.resolve() != data.absolute():
        raise ValueError('Output directory is redirected')
    split = json.loads((HERE / 'split.json').read_text('utf-8'))
    summary = json.loads((data / 'crop-summary.json').read_text('utf-8'))
    if not summary['complete'] or summary['splitHash'] != digest(HERE / 'split.json'):
        raise ValueError('Incomplete or stale crop preparation')
    vocab_path = root / 'original' / 'vocab.txt'
    if digest(vocab_path) != VOCAB_HASH:
        raise ValueError('Vocabulary changed: STOP')
    vocabulary = set(vocab_path.read_text('utf-8').splitlines()[3:])
    if arrow_policy == 'ascii' and set('->=') - vocabulary:
        raise ValueError('Approved ASCII arrow labels are not in vocabulary: STOP')
    fonts_manifest = fetch(root)
    font_paths = [root / 'fonts' / font['family'] / font['file'] for font in fonts_manifest['families']]
    fonts = [ImageFont.truetype(str(path), 40) for path in font_paths]
    vietnamese = ''.join(chr(i) for i in range(0x1ea0, 0x1efa)) + 'ăâđêôơưĂÂĐÊÔƠƯ'
    for font in fonts:
        if not all(glyph_supported(font, char) for char in vietnamese):
            raise ValueError('Font lacks required Vietnamese glyphs')
    rng = random.Random(SEED)
    records, rejected, unmapped = [], [], Counter()
    images_dir = data / 'images'
    images_dir.mkdir(exist_ok=True)

    def label_of(row):
        assert_train_provenance(row, split)
        original, label, unknown = normalize_label(row['text'], vocabulary, arrow_policy)
        if unknown or not 6 <= len(label) <= 126:
            rejected.append({'id': row.get('id'), 'source': row.get('source', row.get('origin')), 'reason': 'unsupported-symbol' if unknown else 'label-length', 'symbols': sorted(unknown)})
            unmapped.update(char for char in original if char in unknown)
            return None
        return original, label

    def save(image, row, name):
        path = images_dir / f'{name}.png'
        image.save(path)
        record = {**row, 'id': name, 'image': f'images/{name}.png', 'sha256': digest(path), 'width': image.width, 'height': image.height, 'split': 'train'}
        records.append(record)

    crop_rows = read_rows(data / 'crops.jsonl')
    exclusion_manifest = json.loads((HERE / 'crop-exclusions.json').read_text('utf-8'))
    exclusions = {row['id']: row for row in exclusion_manifest['excluded']}
    if set(exclusions) - {row['id'] for row in crop_rows}:
        raise ValueError('A reviewed exclusion no longer matches a base crop')
    for row in crop_rows:
        if row['id'] in exclusions:
            if row['imageHash'] != exclusions[row['id']]['imageSha256']:
                raise ValueError('Excluded crop changed; visually review again')
            rejected.append({'id': row['id'], 'source': row['source'], 'reason': exclusions[row['id']]['reason']})
            continue
        labels = label_of(row)
        if labels is None:
            continue
        original, label = labels
        path = data / row['image']
        if path.resolve().parent != (data / 'raw').resolve() or digest(path) != row['imageHash']:
            raise ValueError('Invalid raw crop path/hash')
        image = Image.open(path).convert('RGB')
        base = {**row, 'text': label, 'originalText': original, 'parent': row['id'], 'variant': 'original'}
        save(image, base, row['id'])
        for variant in range(3 if row['source'] == 'real' else 1):
            augmented, params = augment(image, rng)
            save(augmented, {**base, 'variant': f'aug-{variant}', 'augmentation': params}, f"{row['id']}-aug{variant}")

    buckets = defaultdict(list)
    seen = set()
    for row in read_rows(data / 'corpus.jsonl') + domain_templates():
        # Only source-approved text reaches the corpus; split long lines at word boundaries.
        assert_train_provenance({**row, 'source': 'synthetic'}, split)
        words, chunks, chunk = row['text'].split(), [], ''
        for word in words:
            if len(chunk) + len(word) + 1 > 110:
                if chunk:
                    chunks.append(chunk)
                chunk = word
            else:
                chunk = f'{chunk} {word}'.strip()
        if chunk:
            chunks.append(chunk)
        for text in chunks:
            candidate = {**row, 'source': 'synthetic', 'text': text}
            key = (row['origin'], text)
            if key in seen:
                continue
            seen.add(key)
            labels = label_of(candidate)
            if labels is not None:
                buckets[row['origin']].append({**candidate, 'originalText': labels[0], 'text': labels[1]})
    origins = ['real', 'work-text-dev', 'sgk-dev', 'domain-template']
    if any(not buckets[origin] for origin in origins):
        raise ValueError('An approved corpus source has no eligible lines')
    # Shuffle each origin independently; the mixture is fixed before any val measurement.
    for origin in origins:
        rng.shuffle(buckets[origin])
    selected_synthetic = []
    for index in range(3000):
        bucket = buckets[origins[index % len(origins)]]
        selected_synthetic.append(bucket[(index // len(origins)) % len(bucket)])
    if arrow_policy == 'ascii':
        for row in arrow_templates():
            row = {**row, 'source': 'synthetic'}
            original, label = label_of(row)
            selected_synthetic.append({**row, 'originalText': original, 'text': label})
    for index, row in enumerate(selected_synthetic):
        eligible = [i for i, font in enumerate(fonts) if all(char in ARROW_LABELS or glyph_supported(font, char) for char in row['originalText'])]
        if not eligible:
            raise ValueError('No font supports a selected synthetic line')
        font_index = eligible[(index // len(origins)) % len(eligible)]
        image, style = render(row['originalText'], fonts[font_index], rng)
        save(image, {**row, 'variant': 'rendered', 'font': fonts_manifest['families'][font_index]['name'], 'style': style}, f'synthetic-{index:05}')

    for row in records:
        assert_train_provenance(row, split)
        if set(row['text']) - vocabulary or row['height'] != 32 or row['width'] > 2051 or row['split'] != 'train':
            raise ValueError('Invalid training row')
    # Mandatory coverage is checked on actual synthetic images/labels, not just template inputs.
    synthetic = [row for row in records if row['source'] == 'synthetic']
    coverage = {char: sum(char in row['originalText'] for row in synthetic) for char in '=+→(),'}
    coverage['multiDigit'] = sum(any(len(token) > 1 for token in re.findall(r'\d+', row['text'])) for row in synthetic)
    coverage['v1'] = sum('v1' in row['text'] for row in synthetic)
    coverage['dijkstraTable'] = sum('|' in row['text'] and '(' in row['text'] for row in synthetic)
    coverage['upperLowerLabels'] = sum('d(A)' in row['text'] and 'd(b)' in row['text'] for row in synthetic)
    if any(value == 0 for key, value in coverage.items() if key != '→' or arrow_policy == 'ascii') or (arrow_policy == 'ascii' and coverage['→'] < 150):
        raise ValueError('Missing mandatory domain coverage')
    sources = Counter(row['source'] for row in records)
    characters = Counter(''.join(row['text'] for row in records))
    tones = Counter()
    for char, count in characters.items():
        for mark in unicodedata.normalize('NFD', char):
            if mark in '\u0300\u0301\u0303\u0309\u0323':
                tones[unicodedata.name(mark)] += count
    result = {'schema': 1, 'complete': False, 'seed': SEED, 'arrowPolicy': arrow_policy,
              'arrowMappings': ARROW_LABELS if arrow_policy == 'ascii' else {},
              'arrowLinesBySource': {source: sum(any(char in row['originalText'] for char in ARROW_LABELS) for row in records if row['source'] == source) for source in sources},
              'syntheticArrowSymbols': {symbol: sum(symbol in row['originalText'] for row in synthetic) for symbol in ARROW_LABELS},
              'addedArrowTemplates': dict(Counter(row['arrowTemplate'] for row in synthetic if 'arrowTemplate' in row)),
              'vocabSha256': VOCAB_HASH, 'splitSha256': digest(HERE / 'split.json'), 'trainDev': split['trainDev'], 'valDevExcluded': split['valDev'],
              'cropSummary': summary, 'sources': dict(sources), 'total': len(records), 'sourceRatios': {key: value / len(records) for key, value in sources.items()},
              'syntheticOrigins': dict(Counter(row['origin'] for row in synthetic)), 'fonts': fonts_manifest, 'coverage': coverage,
              'characters': dict(sorted(characters.items())), 'digits': {str(i): characters[str(i)] for i in range(10)}, 'toneMarks': dict(tones),
              'unsupportedSymbols': dict(sorted(unmapped.items())), 'labelRejected': len(rejected),
              'rawCrops': dict(Counter(row['source'] for row in crop_rows)), 'finalBaseCrops': dict(Counter(row['source'] for row in records if row['variant'] == 'original')),
              'visualAudit': exclusion_manifest,
              'fontCounts': dict(Counter(row['font'] for row in synthetic)),
              'paperCounts': dict(Counter(row['style']['paper'] for row in synthetic)),
              'struckSynthetic': sum(row['style']['struckDistractor'] for row in synthetic),
              'charactersBySource': {source: dict(sorted(Counter(''.join(row['text'] for row in records if row['source'] == source)).items())) for source in sources}}
    result['retention'] = {}
    for source in ['real', 'generated']:
        base = [row for row in records if row['source'] == source and row['variant'] == 'original']
        truth_count = summary['sources'][source]['solutionTruth']
        kept_truth = sum(len(row['truth']) for row in base)
        result['retention'][source] = {'inputSolutionFragments': truth_count, 'keptFragments': kept_truth,
                                      'droppedFraction': 1 - kept_truth / truth_count, 'keptCrops': len(base),
                                      'pairsWithCrops': len(set(row['pair'] for row in base))}
    write_rows(data / 'train.jsonl', records)
    result['trainJsonlSha256'] = digest(data / 'train.jsonl')
    result['corpusJsonlSha256'] = digest(data / 'corpus.jsonl')
    result['cropsJsonlSha256'] = digest(data / 'crops.jsonl')
    result['scriptSha256'] = {name: digest(HERE / name) for name in ['prepare-crops.mjs', 'prepare-data.py', 'src/data-policy.ts', 'fonts.json', 'crop-exclusions.json']}
    write_rows(data / 'label-rejections.jsonl', rejected)
    (data / 'manifest.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', 'utf-8')
    # Review samples stay gitignored because they include real handwriting and truth.
    samples = REPO / '.ai' / 'train-h' / 'samples'
    samples.mkdir(parents=True, exist_ok=True)
    if samples.resolve() != samples.absolute():
        raise ValueError('Review samples directory is redirected')
    for index in range(30):
        for source in ['real', 'generated', 'synthetic']:
            (samples / f'{index+1:02}-{source}.png').unlink(missing_ok=True)
    chosen = []
    sample_rng = random.Random(SEED + 30)
    for source in ['real', 'generated', 'synthetic']:
        pool = [row for row in records if row['source'] == source and row['variant'] in ['original', 'rendered']]
        chosen.extend(sample_rng.sample(pool, 10))
    sample_rng.shuffle(chosen)
    gallery = ['<!doctype html><html lang="vi"><meta charset="utf-8"><title>8.2 — 30 dòng để soát</title>', '<style>body{font:18px sans-serif;margin:24px;background:#eee}figure{background:white;padding:16px;margin:16px 0}img{height:64px;max-width:100%;object-fit:contain;object-position:left}pre{white-space:pre-wrap}</style>']
    for index, row in enumerate(chosen):
        filename = f'{index + 1:02}-{row["source"]}.png'
        shutil.copyfile(data / row['image'], samples / filename)
        gallery.append(f'<figure><figcaption>{index+1}. {html.escape(row["id"])} — {row["source"]}</figcaption><img src="{filename}"><pre>{html.escape(row["text"])}</pre></figure>')
    caption_font = ImageFont.truetype(str(font_paths[2]), 22)
    for sheet in range(3):
        contact = Image.new('RGB', (1400, 10 * 155), 'white')
        draw = ImageDraw.Draw(contact)
        for offset, row in enumerate(chosen[sheet * 10:(sheet + 1) * 10]):
            y = offset * 155
            draw.text((12, y + 2), f'{sheet * 10 + offset + 1}. {row["id"]} [{row["source"]}]', font=caption_font, fill='black')
            sample = Image.open(data / row['image']).convert('RGB')
            scale = min(2, 1370 / sample.width)
            sample = sample.resize((round(sample.width * scale), round(sample.height * scale)))
            contact.paste(sample, (12, y + 34))
            caption = row['text']
            if len(caption) > 105:
                cut = caption.rfind(' ', 0, 105)
                caption = caption[:cut] + '\n' + caption[cut+1:]
            draw.multiline_text((12, y + 101), caption, font=caption_font, fill='black', spacing=0)
        contact.save(samples / f'contact-{sheet+1}.png')
    gallery.append('</html>')
    write_rows(samples / 'labels.jsonl', chosen)
    (samples / 'index.html').write_text('\n'.join(gallery), 'utf-8')
    # This aggregate manifest contains no sentences or image crops and is safe to review in git.
    (HERE / 'data-manifest.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', 'utf-8')
    print(json.dumps({'total': len(records), 'sources': sources, 'coverage': coverage, 'labelRejected': len(rejected)}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arrow-policy', required=True, choices=['ascii', 'reject', 'pending'], help='ascii is approved in review 8.2-r1; verify-data.py must pass to mark complete')
    args = parser.parse_args()
    root = Path(os.environ.get('MATHTWIN_TRAIN_ROOT', 'D:/work_place/mathtwin-train')).resolve()
    if root != Path('D:/work_place/mathtwin-train').resolve():
        raise ValueError('Use the approved training root')
    prepare(root, args.arrow_policy)
