import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Graph, ProblemSpec, Task } from '@mathtwin/core';
import { parseEdgeText } from '../../../apps/mobile/src/flow/edge-text.js';
import { figureEffort } from './figure-effort.js';
import type { FigureAnnotation } from './figure-geometry.js';
import { loadCases } from './dataset.js';
import { autoSolveDecision } from '../../../apps/mobile/src/flow/auto-solve.js';
import { cameraPreviewReaders } from '../../../apps/mobile/src/preview-readers.js';
import type { ReadOutcome } from '@mathtwin/reader';

const atom = (value: string) => /^[\p{L}_][\p{L}\p{M}\p{N}_'′]*$/u.test(value) ? value : JSON.stringify(value);
const weight = (value: number): string => [String(value), value.toExponential().replace('e+', 'e')].sort((a, b) => a.length - b.length)[0]!;

/** Shortest supported spelling per edge; semicolons avoid decimal/label-digit comma collisions. */
export function shortestEdgeText(graph: Graph): string {
  const labels = new Map(graph.vertices.map((v) => [v.id, v.label]));
  const lines = graph.edges.map((edge) => {
    const u = labels.get(edge.u)!, v = labels.get(edge.v)!;
    const pair = /^\p{L}$/u.test(u) && /^\p{L}$/u.test(v) ? u + v : `${atom(u)}-${atom(v)}`;
    return `${edge.name === undefined ? '' : `@${atom(edge.name)}:`}${pair}${edge.w === undefined ? '' : ` ${weight(edge.w)}`}`;
  });
  const incident = new Set(graph.edges.flatMap((e) => [e.u, e.v]));
  for (const v of graph.vertices) if (!incident.has(v.id)) lines.push(`đỉnh:${atom(v.label)}`);
  const text = lines.join(';');
  const parsed = parseEdgeText(text);
  if ('errors' in parsed) throw new Error(`Cách viết đo công nhập không hợp lệ: ${JSON.stringify(parsed.errors)}`);
  return text;
}

export interface FormEffort { oldForm: number; newTaps: number; extraCharacters: number }
/** Old: open+choose each select, one operation per typed field, and final confirmation. */
export function formEffort(task: Task, format: ProblemSpec['questionFormat']): FormEffort {
  let oldForm = 3, newTaps = 2, extraCharacters = 0; // task selection and solve/confirm
  if (['elements', 'path', 'connectivity', 'postman', 'degree_sequence', 'statements'].includes(task.type)) newTaps++; // Thêm…
  const field = (id: string | undefined) => { if (id) { oldForm++; newTaps++; } };
  switch (task.type) {
    case 'path': case 'shortest_path': field(task.from); field(task.to); break;
    case 'postman': field(task.start); break;
    case 'degree':
      if (task.vertices?.length) { oldForm++; newTaps += task.vertices.length; }
      break;
    case 'euler': case 'hamilton':
      field(task.start);
      if (task.type === 'hamilton') field(task.end);
      if (task.want !== (task.type === 'euler' ? 'any' : 'cycle')) { oldForm += 2; newTaps++; }
      break;
    case 'tsp':
      field(task.start);
      if (task.method !== 'both') { oldForm += 2; newTaps++; }
      break;
    case 'degree_sequence':
      oldForm++; newTaps++; extraCharacters += task.sequence.join(',').length;
      if (!task.simple) { oldForm++; newTaps++; }
      break;
    case 'statements':
      // Thêm… was counted above; the selected advanced task opens its fields automatically.
      for (const item of task.items) {
        // Shared StatementForm: Add, id, text, check dropdown, then its fields.
        oldForm += 5; newTaps += 3;
        extraCharacters += item.id.length + item.text.length;
        for (const [key, value] of Object.entries(item.check)) {
          if (key === 'type') continue;
          if (typeof value === 'boolean' || ['kind', 'name', 'reason'].includes(key)) { oldForm += 2; newTaps += 2; }
          else {
            oldForm++; newTaps++; // focus typed parameter
            extraCharacters += (Array.isArray(value) ? value.join(',') : value === null ? '' : String(value)).length;
          }
        }
      }
      break;
  }
  if (format !== 'tu_luan') {
    oldForm += 2; newTaps++;
    if (task.type !== 'degree_sequence' && task.type !== 'statements') newTaps++;
  }
  return { oldForm, newTaps, extraCharacters };
}

export function manualGraphOps(graph: Graph): number {
  // figureEffort.manualOps only needs labels and edge values; geometry is irrelevant here.
  const figure: FigureAnnotation = { version: 1, width: 1000, height: 1000, box: [0, 0, 1000, 1000], crossings: [],
    vertices: graph.vertices.map((v) => ({ ...v, center: [500, 500], labelBox: [0, 0, 10, 10], contours: [], style: '', gap: 0 })),
    edges: graph.edges.map((e) => ({ ...e, w: e.w ?? null, name: e.name ?? null, polyline: [] })) };
  return figureEffort({ vertices: [], edges: [] }, figure).manualOps;
}
export function statistics(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b), n = sorted.length;
  return n ? { mean: sorted.reduce((a, b) => a + b, 0) / n,
    median: (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2, max: sorted[n - 1]! } : null;
}

/** Counts from the camera, using the same routing decision as the application. */
export function photoEntryEffort(outcome: ReadOutcome) {
  const decision = autoSolveDecision(outcome);
  if (decision.kind === 'manual') return { route: decision.kind, taps: null };
  if (decision.kind === 'solve') return { route: decision.kind, taps: 1 };
  const task = decision.spec.task;
  const missing = task.type === 'shortest_path' || task.type === 'path' ? Number(!task.from) + Number(!task.to)
    : task.type === 'postman' ? Number(!task.start) : 0;
  return { route: decision.kind, taps: 3 + missing }; // capture, choose task, solve (+ any missing parameters)
}

export async function evaluateEntryEffort(root: string, date: string): Promise<string> {
  const photo = await Promise.all(['ok', 'hoi'].map(async (state) => ({ state, ...photoEntryEffort(await cameraPreviewReaders(state).problem([])) })));
  const coreDirectory = join(root, 'testdata/core');
  const core = await Promise.all((await readdir(coreDirectory, { withFileTypes: true })).filter((e) => e.isDirectory()).map(async (entry) => ({
    id: entry.name, spec: JSON.parse(await readFile(join(coreDirectory, entry.name, 'spec.json'), 'utf8')) as ProblemSpec,
  })));
  if (core.length !== 60) throw new Error(`Cần đúng 60 bài core, có ${core.length}.`);
  const synthetic = (await loadCases(join(root, 'testdata/images-synthetic-fig'))).filter((s) => s.meta.split === 'test' && s.figure);
  const samples = [...core.map((s) => ({ ...s, set: 'core', manual: manualGraphOps(s.spec.graph) })),
    ...synthetic.map((s) => ({ id: s.id, spec: s.truth, set: 'synthetic-fig test', manual: figureEffort({ vertices: [], edges: [] }, s.figure!).manualOps }))];
  const rows = samples.map(({ id, spec, set, manual }) => {
    const text = shortestEdgeText(spec.graph), form = formEffort(spec.task, spec.questionFormat);
    return { id, set, vertices: spec.graph.vertices.length, text, oldGraph: manual, oldForm: form.oldForm,
      oldTotal: manual + form.oldForm, characters: text.length, taps: form.newTaps,
      newTotal: text.length + form.newTaps, extraCharacters: form.extraCharacters };
  });
  const md = [`# Công nhập đề — ${date}`, '',
    'Luồng ảnh giai đoạn 10 (đếm từ máy ảnh, không tính mở app/quyền camera hệ thống):', '',
    ...photo.map((row) => `- ${row.route}: **${row.taps} chạm** (${row.state === 'ok' ? 'chụp → lời giải' : 'chụp → chọn dạng bài → Giải; từ/đến đã đọc được'}).`), '',
    `Đủ ${core.length} bài core và ${synthetic.length} ảnh synthetic-fig thuộc split test có figure.json; không giới hạn, không lọc theo độ dễ. Đếm từng ảnh (có các biến thể cùng đồ thị).`, '',
    'Cũ: manualOps nguyên hàm figureEffort (đặt đỉnh, ô gõ nhãn khi không tự đặt A… liên tiếp, cạnh, ô gõ trọng số/tên), cộng form cũ: mở/chọn dạng bài = 2, mỗi ô tham số đã điền = 1, mở/chọn tùy chọn khác mặc định = 2, xác nhận = 1. Không tính thao tác soát ảnh hay sửa lỗi.',
    'Gõ tay: ký tự UTF-16 của cách viết ngắn nhất theo cú pháp đã hỗ trợ (AB, v1-v2, @tên:, trọng số số thường hoặc khoa học ngắn hơn, đỉnh:E; dấu ; phân cách một ký tự), cộng các chạm chọn dạng bài, chip, tùy chọn khác và Giải. Tính thêm một chạm Thêm… với dạng bài ngoài năm chip phổ biến. Mặc định Euler bất kỳ, Hamilton chu trình, TSP cả hai, tự luận. Tham số tùy chọn chỉ chạm khi đề chỉ định. Không tính bàn phím tự sửa hay lỗi gõ. Nếu ask_task thiếu đỉnh đầu/cuối thì cộng thêm chạm chọn tham số; không gộp với ca 3 chạm ở trên.',
    'Hai thang đo khác đơn vị: một ô gõ ở cũ so với từng ký tự ở mới; không diễn giải tỉ lệ là tốc độ hay mức tiết kiệm. Dãy bậc/nhận định vẫn cần gõ ngoài ô cạnh: báo riêng ký tự bổ sung, chưa cộng vào tổng mới theo định nghĩa lô. Nhận định dùng chung StatementForm; tính cả chạm vào ô tham số. Không có đo thời gian người dùng.', '',
    '| Tập / số đỉnh | Số bài | Cũ TB / trung vị / max | Ký tự cạnh TB / trung vị / max | Chạm mới TB / trung vị / max | Tổng mới TB / trung vị / max | Ký tự bổ sung TB / trung vị / max |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];
  const stat = (values: number[]) => { const s = statistics(values); return s ? `${s.mean.toFixed(1)} / ${s.median.toFixed(1)} / ${s.max}` : '—'; };
  for (const set of ['core', 'synthetic-fig test', 'tất cả']) {
    for (const [label, test] of [['tất cả', (_n: number) => true], ['≤ 5', (n: number) => n <= 5], ['6–8', (n: number) => n >= 6 && n <= 8], ['≥ 9', (n: number) => n >= 9]] as const) {
      const group = rows.filter((r) => (set === 'tất cả' || r.set === set) && test(r.vertices));
      md.push(`| ${set} / ${label} | ${group.length} | ${stat(group.map((r) => r.oldTotal))} | ${stat(group.map((r) => r.characters))} | ${stat(group.map((r) => r.taps))} | ${stat(group.map((r) => r.newTotal))} | ${stat(group.map((r) => r.extraCharacters))} |`);
    }
  }
  await mkdir(join(root, 'reports'), { recursive: true });
  const base = join(root, 'reports', `nhap-de-${date}`);
  await writeFile(`${base}.md`, md.join('\n') + '\n');
  await writeFile(`${base}.json`, JSON.stringify({ date, photo, core: core.length, synthetic: synthetic.length, rows }, null, 2) + '\n');
  return `${base}.md`;
}
