import { normalizeDraft } from '@mathtwin/reader';
import type { ReadDraft } from '@mathtwin/reader';
import type { Readers } from './flow/reading.js';
import { workVi } from './work.vi.js';
import { autoSolveVi } from './auto-solve.vi.js';
import { previewWorkLines } from './preview-work.js';
import type { PreviewWork } from './preview-work.js';

/** Explicitly labelled web preview only, never selected on Android. */
export function previewReaders(): Readers {
  const draft: ReadDraft = { representation: 'figure', directed: false,
    vertices: ['A', 'B', 'C'].map((label, i) => ({ label, conf: 1, box: [100 + i * 300, 300, 180 + i * 300, 380] })),
    edges: [{ u: 'A', v: 'B', w: 3, wAlternatives: [8], name: null, conf: 0.6 },
      { u: 'B', v: 'C', w: 2, wAlternatives: [], name: null, conf: 1 }],
    statedFacts: { vertexCount: 3, edgeCount: 2, weightUnit: null },
    question: { rawText: '', format: 'tu_luan', task: { type: 'shortest_path', from: 'A', to: 'C' }, options: [], conf: 1 }, unreadable: [] };
  return { text: { engine: 'preview:fake', readLines: async (_images, signal) => { signal?.throwIfAborted(); return {
    lines: [{ text: workVi.previewLine, conf: .6, alternatives: [], region: 'solution', regionConf: 1, box: [50, 600, 950, 650] }],
    usage: { engine: 'preview:fake', passes: 1, latencyMs: 0 } }; } },
    problem: async (_photos, signal) => { signal?.throwIfAborted(); return { ...normalizeDraft(draft), drafts: [structuredClone(draft)],
      usage: { engine: 'preview:fake', passes: 1, latencyMs: 0 } }; },
    figure: async (_image, signal) => { signal.throwIfAborted(); return structuredClone(draft); } };
}

/** Matches assets/de-bai.png, copied from the synthetic Dijkstra question (no student work). */
export function cameraPreviewReaders(state = 'ok', work: PreviewWork = 'sai'): Readers {
  const draft: ReadDraft = { representation: 'figure', directed: false,
    vertices: [ ['A', 500, 340], ['B', 720, 560], ['C', 500, 780], ['D', 280, 560] ].map(([label, x, y]) => ({
      label: String(label), conf: 1, box: [(Number(x) - 20), (Number(y) - 20) / .9, (Number(x) + 20), (Number(y) + 20) / .9],
    })),
    edges: [ ['A', 'B', 1], ['A', 'C', 1], ['B', 'D', 3], ['C', 'D', 3] ].map(([u, v, w]) => ({
      u: String(u), v: String(v), w: Number(w), wAlternatives: state === 'chua-chac' && u === 'B' ? [5] : [],
      name: null, conf: 1, wConf: state === 'chua-chac' && u === 'B' ? .6 : 1,
    })), statedFacts: { vertexCount: 4, edgeCount: 4, weightUnit: null }, unreadable: [],
    question: { rawText: autoSolveVi.sampleQuestion, format: 'tu_luan',
      task: { type: 'shortest_path', from: 'A', to: 'D' }, options: [], conf: state === 'hoi' ? .6 : 1 } };
  const pause = async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal?.reason); };
      const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 700);
      signal?.addEventListener('abort', abort, { once: true });
    }); signal?.throwIfAborted();
  };
  return { ...previewReaders(), onlineProblem: () => state !== 'mang', onlineReason: () => state === 'mang' ? 'offline' : undefined,
    text: { engine: 'preview:fake', wholePage: true, readLines: async (_images, signal) => {
      await pause(signal); return { lines: previewWorkLines(work), usage: { engine: 'preview:fake', passes: 1, latencyMs: 0 } };
    } },
    problem: async (_photos, signal) => {
      await pause(signal); return { ...normalizeDraft(draft), drafts: [structuredClone(draft)],
        usage: { engine: 'preview:fake', passes: 1, latencyMs: 0 } };
    }, figure: async (_image, signal) => { await pause(signal); return structuredClone(draft); } };
}
