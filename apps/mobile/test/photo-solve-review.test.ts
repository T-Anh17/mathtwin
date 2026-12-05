import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { AskTask } from '../src/PhotoSolveFlow.js';

it('10.2 review: selected vertex chips have a visible selected style', () => {
  const html = renderToStaticMarkup(createElement(AskTask, { busy: false, onSolve: () => {}, spec: {
    graph: { directed: false, vertices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], edges: [] },
    task: { type: 'shortest_path', from: 'a', to: 'b' }, questionFormat: 'tu_luan',
  } }));
  expect(html).toContain('class="chip" aria-pressed="true">A');
  expect(html).toContain('class="chip" aria-pressed="false">B');
  const css = readFileSync(new URL('../src/photo-solve.css', import.meta.url), 'utf8');
  expect(css).toContain('.task-parameter .chip[aria-pressed="true"] { background: var(--primary); color: #fff; border-color: var(--primary); }');
});

it('10.2 review: question photo is dimmed and all close buttons exceed 3:1 contrast on any photo', () => {
  const css = readFileSync(new URL('../src/photo-solve.css', import.meta.url), 'utf8');
  expect(css).toContain('.photo-solve.asking-task .cam-dim { mask: none; -webkit-mask: none; }');
  expect(css).toContain('.photo-solve .cam-top .icon-btn { background: var(--camera); color: #fff; }');
  const tokens = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8');
  const hex = tokens.match(/--camera:\s*#([a-f\d]{6})/i)![1]!;
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
  expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(3);
});
