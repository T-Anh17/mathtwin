"""8.1 only: inspect, infer, export, validate and benchmark; no fine-tuning."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import time

# -I excludes the script directory. Add only this reviewed, repository directory.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
import torch
from model import Decoder, Encoder, VOCAB_SHA256, load_model


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def validate_vocab(path):
    if digest(path) != VOCAB_SHA256:
        raise ValueError('Vocabulary changed: STOP before proceeding')
    return path.read_text('utf-8').splitlines()


def export(model, original, output):
    import onnx
    from onnxconverter_common import float16
    validate_vocab(original / 'vocab.txt')
    output.mkdir(parents=True, exist_ok=True)
    encoder, decoder = Encoder(model).eval(), Decoder(model).eval()
    image = torch.rand(1, 3, 32, 320)
    with torch.inference_mode():
        memory = encoder(image)
        for module, inputs, name, input_names, output_names, axes in [
            (encoder, (image,), 'encoder', ['image'], ['memory'], {'image': {0: 'B', 3: 'W'}, 'memory': {0: 'S', 1: 'B'}}),
            (decoder, (torch.ones(3, 1, dtype=torch.long), memory), 'decoder', ['tokens', 'memory'], ['logits'],
             {'tokens': {0: 'T', 1: 'B'}, 'memory': {0: 'S', 1: 'B'}, 'logits': {0: 'B'}}),
        ]:
            fp32 = output / f'{name}_fp32.onnx'
            torch.onnx.export(module, inputs, str(fp32), input_names=input_names, output_names=output_names,
                              dynamic_axes=axes, opset_version=17, do_constant_folding=True)
            # Keep LayerNorm in fp32: avoids a native ORT CPU fp16 fusion crash.
            graph = float16.convert_float_to_float16(onnx.load(fp32), keep_io_types=True, disable_shape_infer=False,
                                                     op_block_list=float16.DEFAULT_OP_BLOCK_LIST + ['LayerNormalization'])
            onnx.checker.check_model(graph)
            onnx.save(graph, output / f'{name}_fp16.onnx')
    (output / 'vocab.txt').write_bytes((original / 'vocab.txt').read_bytes())


def session(path):
    import onnxruntime as ort
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    return ort.InferenceSession(str(path), options, providers=['CPUExecutionProvider'])


def validate(model, original, output):
    """Actual dynamic W/T/B tests against native PyTorch and shipped h, not just graph shapes."""
    enc, dec = session(output / 'encoder_fp16.onnx'), session(output / 'decoder_fp16.onnx')
    baseline_enc, baseline_dec = session(original / 'encoder_fp16.onnx'), session(original / 'decoder_fp16.onnx')
    result = []
    torch.manual_seed(81)
    with torch.inference_mode():
        # Checkpoint positional buffer has 1024 slots: S = 2*floor(W/4).
        for width, batch in [(32, 1), (97, 1), (320, 2), (777, 1), (1600, 1), (2048, 1)]:
            image = torch.rand(batch, 3, 32, width)
            native = model.encode(image)
            explicit = Encoder(model)(image)
            np.testing.assert_allclose(explicit.numpy(), native.numpy(), rtol=1e-4, atol=2e-5)
            memory = enc.run(None, {'image': image.numpy()})[0]
            old_memory = baseline_enc.run(None, {'image': image.numpy()})[0]
            row = {'width': width, 'batch': batch, 'encoderMaxAbs': float(np.max(np.abs(memory - native.numpy()))),
                   'baselineEncoderMaxAbs': float(np.max(np.abs(memory - old_memory))), 'tokens': []}
            for length in [1, 3, 17, 128]:
                tokens = torch.randint(4, 233, (length, batch))
                tokens[0] = 1
                torch_logits = model.decode(tokens, native)[:, -1].numpy()
                explicit_logits = Decoder(model)(tokens, native).numpy()
                np.testing.assert_allclose(explicit_logits, torch_logits, rtol=1e-4, atol=3e-5)
                logits = dec.run(None, {'tokens': tokens.numpy(), 'memory': memory})[0]
                old = baseline_dec.run(None, {'tokens': tokens.numpy(), 'memory': old_memory})[0]
                if not np.isfinite(logits).all():
                    raise ValueError('Non-finite ONNX logits')
                row['tokens'].append({'length': length, 'maxAbs': float(np.max(np.abs(logits - torch_logits))),
                                      'baselineMaxAbs': float(np.max(np.abs(logits - old))),
                                      'argmaxSame': bool(np.array_equal(logits.argmax(-1), old.argmax(-1)))})
            result.append(row)
    return result


def infer(model, path, vocab):
    from PIL import Image
    with Image.open(path) as source:
        image = source.convert('RGB')
        width = min(4000, max(32, round(32 * image.width / image.height)))
        array = np.asarray(image.resize((width, 32), Image.Resampling.BILINEAR), dtype=np.float32) / 255
    tensor = torch.from_numpy(array.transpose(2, 0, 1)[None])
    ids = [1]
    with torch.inference_mode():
        memory = model.encode(tensor)
        for _ in range(128):
            token = int(model.decode(torch.tensor(ids)[:, None], memory)[0, -1].argmax())
            if token == 2:
                break
            if token < 4:
                raise ValueError('Unexpected reserved token')
            ids.append(token)
    # Caller keeps any real transcription on D:; never put this in public reports.
    return {'text': ''.join(vocab[i] for i in ids[1:]), 'tokens': len(ids) - 1, 'truncated': token != 2}


def benchmark(model, steps, width, length, batch, accumulation):
    if not torch.cuda.is_available():
        raise ValueError('CUDA is required for a measured GTX 1650 benchmark')
    torch.manual_seed(81)
    model = model.cuda().train()
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-5, foreach=False)
    scaler = torch.amp.GradScaler('cuda')
    images = torch.rand(batch, 3, 32, width, device='cuda')
    tokens = torch.randint(4, 233, (length, batch), device='cuda')
    tokens[0] = 1
    target = torch.roll(tokens, -1, 0).transpose(0, 1)
    target[:, -1] = 2
    initial = next(model.parameters()).detach().clone()
    torch.cuda.reset_peak_memory_stats()
    started = None
    updates_before = scaler.get_scale()
    for step in range(steps + accumulation):
        if step == accumulation:
            torch.cuda.synchronize()
            started = time.perf_counter()
        with torch.autocast('cuda', dtype=torch.float16):
            logits = model(images, tokens)
            loss = torch.nn.functional.cross_entropy(logits.flatten(0, 1), target.flatten()) / accumulation
        if not torch.isfinite(loss):
            raise ValueError('Non-finite loss')
        scaler.scale(loss).backward()
        if (step + 1) % accumulation == 0:
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1)
            scaler.step(optimizer)
            scaler.update()
            optimizer.zero_grad(set_to_none=True)
    torch.cuda.synchronize()
    elapsed = time.perf_counter() - started
    changed = not torch.equal(initial, next(model.parameters()).detach())
    if not changed:
        raise ValueError('No optimizer update succeeded (AMP overflow or zero gradient)')
    # This is a disposable synthetic speed probe. It deliberately saves no checkpoint.
    return {'gpu': torch.cuda.get_device_name(), 'torch': torch.__version__, 'width': width, 'targetLength': length,
            'batch': batch, 'accumulation': accumulation, 'measuredMicrosteps': steps, 'seconds': elapsed,
            'linesPerSecond': steps * batch / elapsed, 'peakAllocatedMiB': torch.cuda.max_memory_allocated() / 2**20,
            'peakReservedMiB': torch.cuda.max_memory_reserved() / 2**20, 'optimizerChangedWeights': changed,
            'initialScale': updates_before, 'finalScale': scaler.get_scale(), 'syntheticOnly': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['inspect', 'export', 'validate', 'infer', 'benchmark'])
    parser.add_argument('--root', type=Path, default=Path(os.environ.get('MATHTWIN_TRAIN_ROOT', r'D:\work_place\mathtwin-train')))
    parser.add_argument('--checkpoint', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--image', type=Path)
    parser.add_argument('--steps', type=int, default=16)
    parser.add_argument('--width', type=int, default=320)
    parser.add_argument('--length', type=int, default=64)
    parser.add_argument('--batch', type=int, default=1)
    parser.add_argument('--accumulation', type=int, default=4)
    args = parser.parse_args()
    if args.root.resolve().drive.upper() != 'D:':
        parser.error('Artifacts must stay on D:')
    torch.set_num_threads(2)
    original, output = args.root / 'original', args.output or args.root / 'export'
    if output.resolve().drive.upper() != 'D:':
        parser.error('Exports must stay on D:')
    vocab = validate_vocab(original / 'vocab.txt')
    model = load_model(args.checkpoint or original / 'best_ep11.pth').eval()
    if args.command == 'export':
        export(model, original, output)
        result = {'files': [{'file': path.name, 'bytes': path.stat().st_size, 'sha256': digest(path)} for path in sorted(output.iterdir())]}
    elif args.command == 'validate':
        result = {'dynamicParity': validate(model, original, output)}
    elif args.command == 'infer':
        if not args.image:
            parser.error('--image is required')
        result = infer(model, args.image, vocab)
    elif args.command == 'benchmark':
        if args.steps < args.accumulation or args.steps % args.accumulation or min(args.batch, args.width, args.length, args.accumulation) < 1:
            parser.error('Use positive sizes, steps >= accumulation and divisible by accumulation')
        result = benchmark(model, args.steps, args.width, args.length, args.batch, args.accumulation)
    else:
        result = {'checkpoint': str(args.checkpoint or original / 'best_ep11.pth'), 'parameters': sum(p.numel() for p in model.parameters()),
                  'vocab': len(vocab), 'strictLoad': True, 'torch': torch.__version__, 'cuda': torch.cuda.is_available()}
    logs = args.root / 'logs'
    logs.mkdir(parents=True, exist_ok=True)
    (logs / f'{args.command}.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), 'utf-8')
    print(json.dumps(result, ensure_ascii=True), flush=True)


if __name__ == '__main__':
    main()
