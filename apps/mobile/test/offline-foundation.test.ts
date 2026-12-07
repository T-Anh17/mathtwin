import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsScreen } from '../src/SettingsScreen.js';
import { ProblemFlowScreen } from '../src/ProblemFlowScreen.js';
import { ProblemConfirmScreen } from '../src/ProblemConfirmScreen.js';
import { GraphEditScreen } from '../src/GraphEditScreen.js';
import { SessionScreen } from '../src/SessionScreen.js';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';
import { readDeveloperMode, writeDeveloperMode } from '../src/developer-mode.js';
import { previewReaders } from '../src/preview-readers.js';
import { settingsVi } from '../src/settings.vi.js';
import { productVi } from '../src/product-messages.vi.js';
import { problemVi } from '../src/problem.vi.js';
import { graphEditorVi } from '../src/graph-editor.vi.js';
import { workVi } from '../src/work.vi.js';

const noop = () => {};
const readers = previewReaders();
const photo = { id: 'photo', width: 100, height: 200, page: 0 };
const session = sessionReducer(createSession('offline', ''), { type: 'problem_photos', photos: [photo] });
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])('gates experimental settings, problem reading, graph suggestion and timings with developerMode=%s', (developerMode) => {
  const settings = renderToStaticMarkup(createElement(SettingsScreen, {
    onNavigate: noop, onBenchmark: noop, onDemo: noop, developerMode, problemReaderEnabled: true,
  }));
  expect(settings).toContain(settingsVi.developerMode);
  expect(settings).toContain(settingsVi.h);
  expect(settings).toContain(settingsVi.importModel);
  expect(settings).toContain('import/h2/');
  expect(settings).toContain('encoder_fp16.onnx');
  for (const label of [settingsVi.b, settingsVi.d, settingsVi.demo, productVi.benchmark, settingsVi.enableProblemReader])
    expect(settings.includes(label)).toBe(developerMode);

  const problem = renderToStaticMarkup(createElement(ProblemFlowScreen, {
    session, busy: false, onEvent: noop, onBack: noop, developerMode,
  }));
  expect(problem).not.toContain(workVi.missingReader);
  expect(problem).not.toContain(settingsVi.b);
  const entry = renderToStaticMarkup(createElement(ProblemConfirmScreen, {
    photos: [{ image: 'blob:photo', width: 100, height: 200 }], manual: true, busy: false,
    runner: readers.figure!, onBack: noop, onDone: noop, onReadRequest: noop, developerMode,
  }));
  expect(entry.includes(problemVi.machineRead)).toBe(developerMode);
  const graph = renderToStaticMarkup(createElement(GraphEditScreen, {
    photo: 'blob:photo', decode: async () => { throw new Error('unused'); }, runner: readers.figure!, onBack: noop, developerMode,
  }));
  expect(graph.includes(graphEditorVi.suggest)).toBe(developerMode);

  const timed = renderToStaticMarkup(createElement(SessionScreen, {
    session: { ...session, timings: { solve: 12 } }, onBack: noop, onEvent: noop, busy: false, developerMode,
  }));
  expect(timed.includes(settingsVi.timing)).toBe(developerMode);
});

it('requires the handwriting model only on the photo work path, with settings and manual alternatives', () => {
  const confirmed = sessionReducer(session, { type: 'manual_spec', spec: {
    graph: { directed: false, vertices: [{ id: 'A', label: 'A' }], edges: [] },
    task: { type: 'elements' }, questionFormat: 'tu_luan',
  } });
  for (const source of ['manual', 'photo'] as const) {
    const work = sessionReducer(confirmed, { type: 'work_capture', source });
    const html = renderToStaticMarkup(createElement(SessionScreen, {
      session: work, busy: false, onEvent: noop, onBack: noop, onSettings: noop, readerReady: false,
    }));
    expect(html.includes(workVi.missingReader)).toBe(source === 'photo');
    if (source === 'photo') {
      expect(html).toContain(problemVi.settings);
      expect(html).toContain(workVi.manual);
    }
  }
});

it('defaults developer mode off, persists explicit changes and treats malformed values as off', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value) });
  expect(readDeveloperMode()).toBe(false);
  writeDeveloperMode(true); expect(readDeveloperMode()).toBe(true);
  writeDeveloperMode(false); expect(readDeveloperMode()).toBe(false);
  for (const key of data.keys()) data.set(key, 'invalid');
  expect(readDeveloperMode()).toBe(false);
});

it('tolerates missing or blocked localStorage reads and writes', () => {
  vi.stubGlobal('localStorage', undefined);
  expect(readDeveloperMode()).toBe(false); expect(() => writeDeveloperMode(true)).not.toThrow();
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
  expect(readDeveloperMode()).toBe(false); expect(() => writeDeveloperMode(true)).not.toThrow();
});

it('names the handwriting reader only when its files are ready', async () => {
  const { readyHandwritingModel } = await import('../src/handwriting-model.js');
  const state = (model: 'h' | 'h2', ready: boolean) => ({ model, ready, downloadedBytes: ready ? 1 : 0 }) as never;
  expect(readyHandwritingModel([])).toBeNull();
  expect(readyHandwritingModel([state('h2', false), state('h', false)])).toBeNull();
  expect(readyHandwritingModel([state('h2', false), state('h', true)])).toBe('h');
  expect(readyHandwritingModel([state('h2', true), state('h', true)])).toBe('h2');
  expect(settingsVi.activeReader(null)).not.toContain('Đang dùng');
  const settings = renderToStaticMarkup(createElement(SettingsScreen, { onNavigate: noop, onBenchmark: noop }));
  expect(settings).toContain(settingsVi.activeReader(null));
});
