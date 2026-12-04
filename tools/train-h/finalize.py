"""Export the minimum-CER completed trial to local .models/h2, with provenance and hashes."""
import json
from pathlib import Path
import shutil
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import torch
from model import load_model
from run import digest, export, validate


def main():
    if len(sys.argv) != 1:
        raise ValueError('No overrides: artifacts stay in the authorized local roots')
    root = Path(r'D:\work_place\mathtwin-train')
    trials = []
    for number in [1, 2, 3]:
        directory = root / 'lo-8.3' / f'run-{number}'
        result_file = directory / 'result.json'
        if result_file.exists():
            result = json.loads(result_file.read_text('utf-8'))
            trials.append((result['bestCer'], number, directory, result))
    if not trials:
        raise ValueError('No completed trial; cannot finalize')
    cer, number, directory, result = min(trials, key=lambda item: (item[0], item[1]))
    checkpoint = directory / 'best.pth'
    if digest(checkpoint) != result['bestCheckpointSha256']:
        raise ValueError('Selected checkpoint hash changed')
    validation = json.loads((directory / f"val-{result['bestEpoch']:02d}.json").read_text('utf-8'))
    if not validation['complete'] or validation['exported']['errors'] / validation['exported']['reference'] != cer:
        raise ValueError('Selected checkpoint does not match its complete validation report')
    torch.set_num_threads(2)
    model = load_model(checkpoint).eval()
    original = root / 'original'
    baseline = load_model(original / 'best_ep11.pth').eval()
    cnn_unchanged = all(torch.equal(value, baseline.state_dict()[key]) for key, value in model.state_dict().items() if key.startswith('cnn.'))
    output = root / 'lo-8.3' / 'final-export'
    export(model, original, output)
    parity = validate(model, original, output)
    # Error budget comfortably covers the measured 8.1 fp16 quantization error (~.031).
    if any(row['encoderMaxAbs'] > .1 or any(token['maxAbs'] > .1 for token in row['tokens']) for row in parity):
        raise ValueError('ONNX/native fp16 numerical error exceeds 0.1 absolute budget')
    (root / 'lo-8.3' / 'dynamic-parity.json').write_text(json.dumps(parity, indent=2), 'utf-8')
    destination = HERE.parent.parent / '.models' / 'h2'
    destination.mkdir(parents=True, exist_ok=True)
    for name in ['encoder_fp16.onnx', 'decoder_fp16.onnx', 'vocab.txt']:
        shutil.copyfile(output / name, destination / name)
    shutil.copyfile(original / 'det.onnx', destination / 'det.onnx')
    files = [{'file': name, 'bytes': (destination / name).stat().st_size, 'sha256': digest(destination / name)}
             for name in ['det.onnx', 'encoder_fp16.onnx', 'decoder_fp16.onnx', 'vocab.txt']]
    (destination / 'SHA256SUMS').write_text(''.join(f"{file['sha256']}  {file['file']}\n" for file in files), 'ascii')
    provenance = {'selectedRun': number, 'selectedEpoch': result['bestEpoch'], 'cer': cer,
                  'selection': 'minimum val-dev CER only; ties select earlier run/epoch',
                  'checkpointSha256': digest(checkpoint), 'cnnStateUnchanged': cnn_unchanged,
                  'config': json.loads((directory / 'config.json').read_text('utf-8')),
                  'files': files, 'nativeExplicitParityPassed': True, 'onnxNativeMaxAbsBudget': .1,
                  'scripts': {name: digest(HERE / name) for name in ['train.py', 'run.py', 'model.py', 'compare.mjs', 'finalize.py']}}
    serialized = json.dumps(provenance, indent=2) + '\n'
    (root / 'lo-8.3' / 'h2-provenance.json').write_text(serialized, 'utf-8')
    (destination / 'training.json').write_text(serialized, 'utf-8')
    print(json.dumps({'selectedRun': number, 'selectedEpoch': result['bestEpoch'], 'cer': cer,
                      'cnnStateUnchanged': cnn_unchanged, 'files': files}), flush=True)


if __name__ == '__main__':
    main()
