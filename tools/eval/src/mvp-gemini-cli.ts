import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readProblem, compareText, compareRead } from '@mathtwin/reader';
import type { ReadDraft, ReadUsage, TextReader } from '@mathtwin/reader';
import type { WorkTruth } from '@mathtwin/work';
import { createNodeHandwrittenReader } from '@mathtwin/reader-ocr';
import { FigureReader, NoGlyphReader } from '@mathtwin/reader-figure';
import { GeminiReadError, defaultGeminiModel } from '@mathtwin/reader-gemini';
import type { Readers } from '../../../apps/mobile/src/flow/reading.js';
import type { Session } from '../../../apps/mobile/src/flow/types.js';
import { loadCases } from './dataset.js';
import { loadPairs, pairWorkLines } from './pair-data.js';
import { pairInputHash, runMvpPair } from './mvp-pairs.js';
import { runMvpSample } from './mvp.js';
import type { MvpRow } from './mvp-report.js';
import { syntheticWorkPage } from './work-layout.js';
import type { FigureAnnotation, Point } from './figure-geometry.js';
import { validateWork } from './work-data.js';
import { createLocalH, localHIdentity } from './h-local.js';
import { assertGeminiImagePath, atomicGeminiJson, authorizeGemini, countGeminiConfidenceSources, createGeminiEvalReaders } from './mvp-gemini.js';

const args = process.argv.slice(2), root = resolve(process.cwd());
let confirm = false, responseLogprobs = false, date = new Date().toISOString().slice(0, 10), model = defaultGeminiModel;
let engine: 'gemini' | 'h' = 'gemini', problemRead: 'none' | 'gemini' = 'none';
let source: 'generated' | undefined, directory: string | undefined, tag = '', limit = 40, rpm = 1, dailyLimit = 20, maxImageSide = 1600;
let selectedIds: string[] | undefined, hModel: string | undefined, hDetector: string | undefined;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--confirm' && !confirm) { confirm = true; continue; }
  if (args[i] === '--logprobs' && !responseLogprobs) { responseLogprobs = true; continue; }
  const flag = args[i], value = args[++i];
  if (flag === '--date' && /^\d{4}-\d{2}-\d{2}$/u.test(value ?? '')) date = value!;
  else if (flag === '--model' && /^gemini-[a-z0-9.-]+$/u.test(value ?? '')) model = value!;
  else if (flag === '--engine' && (value === 'gemini' || value === 'h')) engine = value;
  else if (flag === '--problem-read' && (value === 'none' || value === 'gemini')) problemRead = value;
  else if (flag === '--source' && value === 'generated') source = value;
  else if (flag === '--dir' && value) directory = resolve(value);
  else if (flag === '--h-model-dir' && value) hModel = resolve(value);
  else if (flag === '--h-detector-dir' && value) hDetector = resolve(value);
  else if (flag === '--tag' && /^[a-z0-9-]+$/u.test(value ?? '')) tag = `-${value}`;
  else if (flag === '--ids' && /^[a-z0-9,-]+$/u.test(value ?? '')) selectedIds = [...new Set(value!.split(','))];
  else if (['--limit', '--rpm', '--daily-limit', '--max-image-side'].includes(flag ?? '') && Number.isSafeInteger(Number(value)) && Number(value) > 0) {
    if (flag === '--limit') limit = Number(value);
    if (flag === '--rpm') rpm = Number(value);
    if (flag === '--daily-limit') dailyLimit = Number(value);
    if (flag === '--max-image-side') maxImageSide = Number(value);
  } else throw new Error('Dùng eval:mvp -- --engine gemini|h --problem-read none|gemini --confirm [--logprobs] [--source generated --dir .ai/data/generated-dung] [--limit N] [--ids id,id] [--model gemini-…] [--rpm N] [--daily-limit N] [--date YYYY-MM-DD] [--tag tên].');
}
const apiKey = authorizeGemini(confirm, process.env.GEMINI_API_KEY);
if (engine !== 'gemini' && problemRead !== 'gemini') throw new Error('Lệnh này cần chọn Gemini cho đề hoặc bài làm.');
if (source && !directory || directory && !source) throw new Error('--source generated cần --dir và ngược lại.');
if (hDetector && !hModel) throw new Error('--h-detector-dir cần --h-model-dir.');
const pairs = source ? await loadPairs(directory!, source) : undefined;
const synthetic = pairs ? undefined : await loadCases(join(root, 'testdata/images-synthetic-hw'));
const all = pairs ?? synthetic!;
const chosen = selectedIds ? selectedIds.map((id) => all.find((sample) => sample.id === id) ?? (() => { throw new Error('Không tìm thấy mã ca đã chọn.'); })()) : all.slice(0, limit);
if (!chosen.length) throw new Error('Không có ca đo.');
// Preflight ALL uploads before any call; metadata alone cannot authorize images.
for (const sample of chosen) {
  const files = 'workFiles' in sample ? [...sample.problemFiles, ...sample.workFiles] : sample.files;
  if ('meta' in sample && sample.meta.source === 'real') throw new Error('Không gửi ảnh thật lên Gemini.');
  for (const file of files) await assertGeminiImagePath(root, join(sample.directory, file));
}
const config = { model, engine, problemRead, maxImageSide, responseLogprobs, hModel: hModel ?? null, hDetector: hDetector ?? null,
  hIdentity: hModel ? await localHIdentity(hModel, hDetector ?? hModel) : null };
const sourceHash = createHash('sha256').update(JSON.stringify(config));
async function hashSources(folder: string): Promise<void> {
  for (const entry of (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await hashSources(path);
    else if (entry.name.endsWith('.ts')) sourceHash.update(path).update(await readFile(join(root, path)));
  }
}
for (const folder of ['packages/reader-gemini/src', 'packages/reader/src', 'packages/core/src', 'packages/work/src',
  'packages/reader-ocr-shared/src', 'tools/eval/src', 'apps/mobile/src/flow']) await hashSources(folder);
sourceHash.update(await readFile(join(root, 'tools/models/manifest.json')));
// H2 may corroborate Gemini only when explicitly supplied; legacy H is not H2.
const h2 = engine === 'gemini' && hModel ? await createLocalH(hModel, hDetector ?? hModel) : undefined;
const h = engine === 'h' ? hModel ? await createLocalH(hModel, hDetector ?? hModel) : await createNodeHandwrittenReader() : undefined;
const revision = sourceHash.digest('hex');
const folder = join(root, 'reports/.debug', `mvp-gemini-${source ?? 'synthetic-hw'}-${date}-${engine}-${problemRead}${tag}`);
const output = join(root, 'reports', `mvp-gemini-${source ?? 'synthetic-hw'}-${date}-${engine}-${problemRead}${tag}`);
await mkdir(folder, { recursive: true });
const gemini = await createGeminiEvalReaders({ root, cache: join(folder, 'images'), apiKey, model, revision, rpm, dailyLimit, maxImageSide, responseLogprobs,
  ...(h2 ? { offlineH2: h2 } : {}) });
const text: TextReader = h ?? gemini.text;
const figure = new FigureReader({ glyphReader: new NoGlyphReader() });
const readers: Readers = { text, problem: async (images, signal) => {
  // Read once through the shared normalizer; a successful model output still
  // enters problem_confirm before the existing simulated user presses Solve.
  const result = await gemini.vision.read(images, 'edges', signal);
  const read = await readProblem(images, { reader: { engine: 'gemini', read: async () => result }, passes: 1, ...(signal ? { signal } : {}) });
  if (read.issues.some((issue) => issue.code === 'read_failed')) throw new GeminiReadError('bad_response');
  return read;
}, figure: async (image, signal): Promise<ReadDraft> => problemRead === 'gemini'
  ? (await gemini.vision.read([image], 'edges', signal)).draft // same image cache; no second API call
  : (await figure.read([image], 'edges', signal)).draft };
const signal = AbortSignal.timeout(5 * 60 * 60_000);
const rows: MvpRow[] = [], failures: { id: string; code: string }[] = [];
const scores: { id: string; text: ReturnType<typeof compareText>; problem: ReturnType<typeof compareRead> | null }[] = [];
const confidenceBySample = new Map<string, Record<string, ReadUsage>>();
const persist = async () => {
  // Successful image reads include cache hits and partially completed cases.
  // Deduplicate the shared cache identity across checkpoints and resumed cases.
  const confidenceSources = countGeminiConfidenceSources(Object.values(Object.assign({}, ...confidenceBySample.values()) as Record<string, ReadUsage>));
  const summary = { planned: chosen.length, completed: rows.length, failures: failures.length,
    confidenceSources,
    apiRequestsThisRun: gemini.audit.requests, imageCacheHitsThisRun: gemini.audit.cacheHits,
    verdictCorrect: rows.filter((row) => row.comparison.verdictCorrect).length,
    falseWrong: rows.filter((row) => row.expected.verdict === 'DUNG' && row.finalVerdict === 'SAI').length,
    falseCorrect: rows.filter((row) => row.expected.verdict === 'SAI' && row.finalVerdict === 'DUNG').length,
    workQuestions: rows.reduce((n, row) => n + row.workQuestions, 0), reviews: rows.reduce((n, row) => n + row.reviews, 0),
    seconds: rows.reduce((n, row) => n + row.machineMs / 1000, 0) };
  await atomicGeminiJson(output + '.json', { date, config, revision, summary, scores, failures,
    rows: rows.map(({ session: _session, result: _result, solution: _solution, ...row }) => row) });
  await writeFile(output + '.md', `# Đo Gemini — ${date}\n\n${summary.completed}/${summary.planned} ca hoàn tất; ${summary.failures} lỗi. Đọc bài: ${engine}; đọc đề: ${problemRead}; model: ${model}; responseLogprobs: ${responseLogprobs}.\n\nTrùng nhãn: ${summary.verdictCorrect}/${summary.planned}; chấm oan: ${summary.falseWrong}; bài sai ra ĐÚNG: ${summary.falseCorrect}. Hỏi dòng: ${summary.workQuestions}; lượt soát: ${summary.reviews}. Thời gian máy: ${summary.seconds.toFixed(1)} s (bao gồm chờ giới hạn tốc độ).\n\nNguồn confidence dòng OCR bài làm (ảnh duy nhất đã lưu, gồm ca chưa hoàn tất và cache khi tiếp tục): ${Object.entries(confidenceSources).map(([source, count]) => `${source}: ${count}`).join('; ')}.\n\nLỗi: ${failures.length ? failures.map(({ id, code }) => `${id}: ${code}`).join('; ') : 'không có'}.\n\nẢnh tổng hợp/AI sinh; xác nhận và sửa bài được mô phỏng bằng nhãn chuẩn. Không suy ra chất lượng từ lượt chưa hoàn tất. OCR và nguồn confidence từng ảnh lưu tại checkpoint images; chạy lại cùng lệnh để tiếp tục. Không có khóa API trong báo cáo.\n`);
};
try {
  for (const sample of chosen) {
    const path = join(folder, `${sample.id}.json`);
    const inputHash = 'workFiles' in sample ? await pairInputHash(sample) : createHash('sha256')
      .update(await readFile(join(sample.directory, '1.png'))).update(JSON.stringify(sample.truth))
      .update(await readFile(join(sample.directory, 'work.json'))).update(await readFile(join(sample.directory, 'lines.json')))
      .update(await readFile(join(sample.directory, 'layout.json'))).digest('hex');
    let saved: { revision: string; inputHash: string; session: Session; row?: MvpRow; score?: typeof scores[number]; confidenceByImage?: Record<string, ReadUsage> } | undefined;
    try { saved = JSON.parse(await readFile(path, 'utf8')) as typeof saved; }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
    if (saved && (saved.revision !== revision || saved.inputHash !== inputHash)) throw new Error('Checkpoint khác code/cấu hình/ảnh/nhãn; dùng --tag mới.');
    gemini.audit.confidenceByImage = saved?.confidenceByImage ?? {};
    confidenceBySample.set(sample.id, gemini.audit.confidenceByImage);
    if (saved?.row && saved.score) { rows.push(saved.row); scores.push(saved.score); console.log(`${sample.id}: đã lưu`); continue; }
    const checkpoint = (session: Session) => atomicGeminiJson(path, { revision, inputHash, session, confidenceByImage: gemini.audit.confidenceByImage });
    try {
      let row: MvpRow, reference: Parameters<typeof compareText>[1];
      if ('workFiles' in sample) {
        reference = (await pairWorkLines(sample.lines, sample.workFiles.map((file) => join(sample.directory, file)))).map((line) => ({ ...line, region: line.region ?? 'solution' }));
        row = await runMvpPair(sample, date, readers, signal, checkpoint, saved?.session, undefined, problemRead);
      } else {
        const page = await syntheticWorkPage(root, sample.id);
        page.image.source = join(sample.directory, '1.png');
        const workTruth = JSON.parse(await readFile(join(sample.directory, 'work.json'), 'utf8')) as WorkTruth;
        validateWork(sample.truth, workTruth, page.lines);
        reference = page.lines.map((line) => ({ ...line, region: line.region ?? 'solution' }));
        const svg = await readFile(join(sample.directory, 'source.svg'), 'utf8');
        const project = ([x, y]: Point): Point => sample.id.endsWith('perspective') ? [25 + 950 * (x / 1000 + .018 * y / 1440) / (1 + .035 * y / 1440), 16 + 1408 * (y / 1440) / (1 + .035 * y / 1440)] : [x, y];
        const annotation: FigureAnnotation = { version: 1, width: page.image.width, height: page.image.height, box: [0, 0, page.image.width, page.image.height], crossings: [],
          vertices: sample.truth.graph.vertices.map((v) => {
            const match = new RegExp(`data-vertex="${v.id}" d="M ([\\d.]+) ([\\d.]+)`).exec(svg);
            if (!match) throw new Error('Thiếu tọa độ đỉnh chuẩn.');
            const x = Number(match[1]) - 18, y = Number(match[2]) + 9;
            return { ...v, center: project([x, y]), labelBox: [...project([x - 9, y - 17]), ...project([x + 18, y + 10])] as [number, number, number, number], contours: [], style: 'synthetic-hw', gap: 0 };
          }), edges: sample.truth.graph.edges.map((edge) => ({ ...edge, w: edge.w ?? null, name: edge.name ?? null, polyline: [] })) };
        row = await runMvpSample({ id: sample.id, date, image: page.image, truth: sample.truth, workTruth, reference: page.lines, region: page.region,
          figure: annotation, readers, signal, problemRead, checkpoint, ...(saved ? { saved: saved.session } : {}) });
      }
      const observed = [...(row.session.workPages ?? [])].sort((a, b) => a.page - b.page).flatMap((page) => page.raw);
      const score = { id: sample.id, text: compareText(observed, reference), problem: row.session.problemRead ? compareRead(row.session.problemRead, sample.truth) : null };
      await atomicGeminiJson(path, { revision, inputHash, session: row.session, row, score, confidenceByImage: gemini.audit.confidenceByImage });
      rows.push(row); scores.push(score);
      console.log(`${sample.id}: ${row.finalVerdict}`);
    } catch (error) {
      failures.push({ id: sample.id, code: error instanceof GeminiReadError ? error.code : signal.aborted ? 'cancelled' : 'evaluation_failed' });
      console.error(`${sample.id}: ${failures.at(-1)!.code}, checkpoint đã giữ`);
      await persist();
      // A quota/auth failure must not consume another request for every image.
      if (error instanceof GeminiReadError && ['quota', 'auth', 'logprobs_unsupported'].includes(error.code) || signal.aborted) break;
    }
    await persist();
  }
  await persist();
  if (failures.length || rows.length !== chosen.length) process.exitCode = 1;
} finally { await h?.close(); await h2?.close(); }
