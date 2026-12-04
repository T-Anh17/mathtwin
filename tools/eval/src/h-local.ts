// Evaluation-only model selection. App manifest and product reader stay unchanged.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HandwrittenLineReader, parseHandwrittenVocabulary } from '@mathtwin/reader-ocr-shared';
import type { OrtLike } from '@mathtwin/reader-ocr-shared';
import type { Tensor } from 'onnxruntime-node';

const VOCAB = '17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1';

export async function localHIdentity(modelRoot: string, detectorRoot: string) {
  const files = ['det.onnx', 'encoder_fp16.onnx', 'decoder_fp16.onnx', 'vocab.txt'];
  const identities = await Promise.all(files.map(async (filename) => {
    const bytes = await readFile(join(filename === 'det.onnx' ? detectorRoot : modelRoot, filename));
    return { filename, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }));
  if (identities.find((file) => file.filename === 'vocab.txt')?.sha256 !== VOCAB) throw new Error('Vocabulary changed: STOP');
  const manifest = JSON.parse(await readFile(join(process.cwd(), 'tools/models/manifest.json'), 'utf8')) as { files: { model: string; filename: string; sha256: string }[] };
  const detectorHash = manifest.files.find((file) => file.model === 'h' && file.filename === 'det.onnx')?.sha256;
  if (identities[0]!.sha256 !== detectorHash) throw new Error('Detector integrity failure');
  return identities;
}

export async function createLocalH(modelRoot: string, detectorRoot: string): Promise<HandwrittenLineReader> {
  const runtime = await import('onnxruntime-node');
  const ort: OrtLike = {
    createSession: async (model) => {
      const options = { executionProviders: ['cpu'], intraOpNumThreads: 2 };
      const session = typeof model === 'string' ? await runtime.InferenceSession.create(model, options) : await runtime.InferenceSession.create(model, options);
      return { inputNames: session.inputNames, outputNames: session.outputNames,
        run: (feeds) => session.run(feeds as Record<string, Tensor>), release: () => session.release() };
    },
    tensor: (type, data, dims) => type === 'float32' ? new runtime.Tensor('float32', data as Float32Array, dims) : new runtime.Tensor('int64', data as BigInt64Array, dims),
  };
  return HandwrittenLineReader.create(ort, { detector: join(detectorRoot, 'det.onnx'), encoder: join(modelRoot, 'encoder_fp16.onnx'),
    decoder: join(modelRoot, 'decoder_fp16.onnx') }, parseHandwrittenVocabulary(await readFile(join(modelRoot, 'vocab.txt'), 'utf8')),
  undefined, { ratio: 1.8, gap: 2.5, threshold: .3 });
}
