"""Local batch 8.3 training. Selection uses only full-page ONNX val-dev DP CER."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import numpy as np
from PIL import Image
import torch
from model import load_model
from run import digest, validate_vocab


def atomic_json(path, value):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=True, indent=2) + '\n', 'utf-8')
    temporary.replace(path)


def save(path, value):
    temporary = path.with_suffix('.tmp')
    torch.save(value, temporary)
    temporary.replace(path)


def load_training_data(root, vocab):
    """Only train.jsonl is a source of examples; all files are checked before CUDA."""
    data = root / 'data' / 'lo-8.2'
    manifest = json.loads((data / 'manifest.json').read_text('utf-8'))
    split = json.loads((HERE / 'split.json').read_text('utf-8'))
    if (not manifest['complete'] or manifest['total'] != 3572
            or digest(data / 'train.jsonl') != manifest['trainJsonlSha256']
            or digest(HERE / 'split.json') != manifest['splitSha256']
            or digest(root / 'original' / 'vocab.txt') != manifest['vocabSha256']):
        raise ValueError('Approved dataset/split/vocab integrity failure')
    rows = [json.loads(line) for line in (data / 'train.jsonl').read_text('utf-8').splitlines()]
    lookup = {char: i for i, char in enumerate(vocab) if i >= 4}
    examples = []
    for row in rows:
        if (row['split'] != 'train' or row['source'] not in ['real', 'generated', 'synthetic']
                or (row['source'] == 'real' or row.get('origin') == 'real') and row['pair'] not in split['trainDev']):
            raise ValueError('Disallowed training provenance')
        path = (data / row['image']).resolve(strict=True)
        if path.parent != (data / 'images').resolve() or digest(path) != row['sha256']:
            raise ValueError('Training image path/hash failure')
        if not 6 <= len(row['text']) <= 126 or not 32 <= row['width'] <= 2051:
            raise ValueError('Training example outside approved limits')
        ids = [lookup[char] for char in row['text']]
        with Image.open(path) as image:
            if image.mode != 'RGB' or image.size != (row['width'], 32):
                raise ValueError('Training image format failure')
            pixels = torch.from_numpy(np.asarray(image, dtype=np.float32).copy().transpose(2, 0, 1) / 255)
        examples.append((pixels, torch.tensor([1] + ids), torch.tensor(ids + [2]), row['source']))
    if len(rows) != manifest['total'] or dict(Counter(row['source'] for row in rows)) != manifest['sources']:
        raise ValueError('Training source count mismatch')
    return examples, manifest


def balanced_indices(examples, count, seed):
    if count % 3:
        raise ValueError('Sample count must be divisible by three')
    generator = torch.Generator().manual_seed(seed)
    selected = []
    for source in ['real', 'generated', 'synthetic']:
        pool = [i for i, item in enumerate(examples) if item[3] == source]
        if not pool:
            raise ValueError('All three approved training sources must be present')
        chosen = []
        while len(chosen) < count // 3:
            chosen.extend(pool[i] for i in torch.randperm(len(pool), generator=generator).tolist())
        selected.extend(chosen[:count // 3])
    return [selected[i] for i in torch.randperm(count, generator=generator).tolist()]


def measure(root, directory, checkpoint, epoch):
    export_dir = directory / 'export'
    commands = [
        [sys.executable, '-I', str(HERE / 'run.py'), 'export', '--root', str(root),
         '--checkpoint', str(checkpoint), '--output', str(export_dir)],
        ['node', str(HERE / 'compare.mjs'), '--fine-tuned', '--candidate', str(export_dir),
         '--output', str(directory / f'val-{epoch:02d}.json')],
    ]
    for name, command in zip(['export', 'compare'], commands):
        with (directory / f'{name}-{epoch:02d}.log').open('w', encoding='utf-8') as log:
            subprocess.run(command, cwd=HERE.parent.parent, stdout=log, stderr=subprocess.STDOUT, check=True,
                           timeout=1200)
    result = json.loads((directory / f'val-{epoch:02d}.json').read_text('utf-8'))
    if not result['complete'] or len(result['rows']) != 6:
        raise ValueError('Incomplete validation cannot select a checkpoint')
    return result['exported']['errors'] / result['exported']['reference'], result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(r'D:\work_place\mathtwin-train'))
    parser.add_argument('--run', type=int, required=True, choices=[1, 2, 3])
    parser.add_argument('--lr', type=float, default=5e-6)
    parser.add_argument('--epochs', type=int, default=12)
    parser.add_argument('--samples', type=int, default=960)
    parser.add_argument('--accumulation', type=int, default=8)
    parser.add_argument('--patience', type=int, default=3)
    parser.add_argument('--seed', type=int, default=8301)
    parser.add_argument('--freeze', choices=['cnn', 'features'], default='cnn')
    parser.add_argument('--resume', action='store_true')
    args = parser.parse_args()
    root = args.root.resolve()
    if root != Path(r'D:\work_place\mathtwin-train').resolve():
        parser.error('Training root is fixed to the authorized D: directory')
    if args.samples <= 0 or args.samples % (3 * args.accumulation) or min(args.epochs, args.patience, args.accumulation) < 1 or not 0 < args.lr <= 1e-4:
        parser.error('Invalid training limits; samples must be divisible by 3 * accumulation')
    if not torch.cuda.is_available() or '1650' not in torch.cuda.get_device_name():
        parser.error('The authorized GTX 1650 CUDA device is required')
    torch.set_num_threads(2)
    torch.manual_seed(args.seed)
    torch.cuda.manual_seed_all(args.seed)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    vocab = validate_vocab(root / 'original' / 'vocab.txt')
    if digest(root / 'original' / 'best_ep11.pth') != 'f73bc43c152f882a7de3adc38be93901070ecc4b1bbf6ffa02440fd0906fa3ff':
        raise ValueError('Original checkpoint integrity failure')
    examples, manifest = load_training_data(root, vocab)
    directory = root / 'lo-8.3' / f'run-{args.run}'
    directory.mkdir(parents=True, exist_ok=True)
    config = {**vars(args), 'root': str(root), 'batch': 1, 'amp': 'fp16 with fp32 forward retry on overflow', 'weightDecay': .01,
              'maxGradNorm': 1, 'selection': 'minimum full-page ONNX DP CER on frozen val-dev only',
              'sampling': 'exactly one third per source per epoch, shuffled cycles without replacement',
              'datasetSha256': manifest['trainJsonlSha256'], 'splitSha256': manifest['splitSha256'],
              'initialCheckpointSha256': digest(root / 'original' / 'best_ep11.pth'),
              'generalHandwritingData': False, 'gpu': torch.cuda.get_device_name(), 'torch': torch.__version__}
    config.pop('resume')
    if args.resume:
        if json.loads((directory / 'config.json').read_text('utf-8')) != config:
            raise ValueError('Resume configuration differs')
    else:
        # Exclusive creation reserves this run even if it later fails; never silently run a fourth trial.
        with (directory / 'config.json').open('x', encoding='utf-8') as file:
            json.dump(config, file, indent=2)
    model = load_model(root / 'original' / 'best_ep11.pth').cuda()
    frozen = model.cnn if args.freeze == 'cnn' else model.cnn.model.features
    frozen.requires_grad_(False)
    parameters = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(parameters, lr=args.lr, weight_decay=.01, foreach=False)
    scaler = torch.amp.GradScaler('cuda', init_scale=1024)
    history, best, stale, start_epoch, elapsed_before = [], float('inf'), 0, 1, 0
    if args.resume and (directory / 'latest.pt').exists():
        state = torch.load(directory / 'latest.pt', map_location='cpu', weights_only=True)
        model.load_state_dict(state['model'], strict=True)
        optimizer.load_state_dict(state['optimizer'])
        scaler.load_state_dict(state['scaler'])
        history, best, stale, start_epoch = state['history'], state['best'], state['stale'], state['epoch'] + 1
        elapsed_before = state['elapsedSeconds']
        torch.set_rng_state(state['rng'])
        torch.cuda.set_rng_state(state['cudaRng'])
    else:
        # Baseline is an eligible checkpoint: training never forces adoption of a regression.
        best, result = measure(root, directory, root / 'original' / 'best_ep11.pth', 0)
        history.append({'epoch': 0, 'cer': best, 'trainLoss': None, 'trainSeconds': 0,
                        'digitLinesWrong': result['exported']['digitLinesWrong']})
        save(directory / 'best.pth', {key: value.detach().cpu() for key, value in model.state_dict().items()})
        atomic_json(directory / 'history.json', history)
        print(json.dumps(history[-1]), flush=True)
    begun = time.monotonic()
    stop = 'maximum_epochs'
    for epoch in range(start_epoch, args.epochs + 1):
        if elapsed_before + time.monotonic() - begun >= 5.5 * 3600:
            stop = 'time_limit'; break
        model.train()
        # Frozen BN statistics and CNN dropout must stay frozen too.
        frozen.eval()
        optimizer.zero_grad(set_to_none=True)
        total_loss, tokens_seen, updates, skipped, fp32_retries = 0., 0, 0, 0, 0
        started = time.monotonic()
        torch.cuda.reset_peak_memory_stats()
        indices = balanced_indices(examples, args.samples, args.seed + epoch)
        for step, index in enumerate(indices):
            image, tokens, target, _ = examples[index]
            image, tokens, target = image[None].cuda(), tokens[:, None].cuda(), target.cuda()
            with torch.autocast('cuda', dtype=torch.float16):
                logits = model(image, tokens)
                loss = torch.nn.functional.cross_entropy(logits[0], target)
            if not torch.isfinite(loss):
                # Some pretrained attention activations overflow fp16 even with a small LR.
                # Retry this same example in fp32 before backward; never drop it from sampling.
                del logits, loss
                logits = model(image, tokens)
                loss = torch.nn.functional.cross_entropy(logits[0], target)
                fp32_retries += 1
                if not torch.isfinite(loss):
                    raise ValueError(f'Non-finite fp32 loss at epoch {epoch}, microstep {step + 1}, index {index}')
            total_loss += float(loss.detach()) * len(target)
            tokens_seen += len(target)
            scaler.scale(loss / args.accumulation).backward()
            if (step + 1) % args.accumulation == 0:
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(parameters, 1)
                old_scale = scaler.get_scale()
                scaler.step(optimizer)
                scaler.update()
                skipped += int(scaler.get_scale() < old_scale)
                updates += int(scaler.get_scale() >= old_scale)
                optimizer.zero_grad(set_to_none=True)
            if (step + 1) % 120 == 0:
                print(json.dumps({'epoch': epoch, 'microsteps': step + 1, 'loss': total_loss / tokens_seen,
                                  'seconds': time.monotonic() - started}), flush=True)
        torch.cuda.synchronize()
        train_seconds = time.monotonic() - started
        if not updates:
            raise ValueError('No optimizer update succeeded')
        candidate = directory / 'candidate.pth'
        save(candidate, {key: value.detach().cpu() for key, value in model.state_dict().items()})
        cer, result = measure(root, directory, candidate, epoch)
        improved = cer < best
        if improved:
            best, stale = cer, 0
            save(directory / 'best.pth', {key: value.detach().cpu() for key, value in model.state_dict().items()})
        else:
            stale += 1
        history.append({'epoch': epoch, 'trainLoss': total_loss / tokens_seen, 'cer': cer, 'best': improved,
                        'trainSeconds': train_seconds, 'elapsedSeconds': elapsed_before + time.monotonic() - begun,
                        'samples': args.samples, 'sourceSamples': dict(Counter(examples[i][3] for i in indices)),
                        'optimizerUpdates': updates, 'ampSkippedUpdates': skipped,
                        'fp32ForwardRetries': fp32_retries,
                        'peakAllocatedMiB': torch.cuda.max_memory_allocated() / 2**20,
                        'peakReservedMiB': torch.cuda.max_memory_reserved() / 2**20,
                        'digitLinesWrong': result['exported']['digitLinesWrong'],
                        'confidentWrong': result['exported']['confidentWrong'],
                        'confidentLines': result['exported']['confidentLines']})
        atomic_json(directory / 'history.json', history)
        save(directory / 'latest.pt', {'model': model.state_dict(), 'optimizer': optimizer.state_dict(),
             'scaler': scaler.state_dict(), 'history': history, 'best': best, 'stale': stale, 'epoch': epoch,
             'elapsedSeconds': history[-1]['elapsedSeconds'], 'rng': torch.get_rng_state(),
             'cudaRng': torch.cuda.get_rng_state()})
        print(json.dumps(history[-1]), flush=True)
        if stale >= args.patience:
            stop = 'early_stopping_val_cer'; break
    atomic_json(directory / 'result.json', {'stop': stop, 'bestCer': best,
                'bestEpoch': min(history, key=lambda row: row['cer'])['epoch'],
                'bestCheckpointSha256': digest(directory / 'best.pth'), 'history': history})


if __name__ == '__main__':
    main()
