import React, { useRef, useState } from 'react';
import { applyConfirmation } from '@mathtwin/reader';
import type { ProblemSpec } from '@mathtwin/core';
import type { ReadOutcome } from '@mathtwin/reader';
import type { GraphLayout, ProblemDestination } from './flow/types.js';
import type { FigureDraftRunner } from './flow/reading.js';
import type { ProblemPhoto } from './ProblemConfirmScreen.js';
import { initialProblem, confirmProblem } from './flow/confirmation.js';
import { autoLayout, formatEdgeText, parseEdgeText } from './flow/edge-text.js';
import { entryBlockedReason, entryGraph } from './flow/entry.js';
import { graphDrawing } from './flow/graph.js';
import { editorFromGraph } from './graph-editor.js';
import { GraphEditScreen } from './GraphEditScreen.js';
import { decodeImage } from './images.js';
import { EntryTaskForm } from './EntryTaskForm.js';
import { Actions, Topbar } from './product-ui.js';
import { entryVi as m } from './entry.vi.js';
import { problemVi, confirmationQuestionText, confirmationCandidateText } from './problem.vi.js';
import { questionText } from './flow/confirmation.js';
import './solution.css';

export function ProblemEntryScreen({ outcome, initialSpec, initialLayout, photos, busy, runner, onBack, onDone, onEditPhotos, onRotatePhoto }: {
  outcome?: ReadOutcome; initialSpec?: ProblemSpec; initialLayout?: GraphLayout; photos: ProblemPhoto[]; busy: boolean; runner: FigureDraftRunner;
  onBack: () => void; onDone: (spec: ProblemSpec, layout?: GraphLayout, next?: ProblemDestination) => void;
  onEditPhotos?: () => void; onRotatePhoto?: (page: number) => void;
}) {
  const [spec, setSpec] = useState(() => structuredClone(initialSpec ?? initialProblem(outcome)));
  const [text, setText] = useState(() => formatEdgeText(spec.graph));
  const [layout, setLayout] = useState(() => initialLayout ?? autoLayout(spec.graph, spec.graph.vertices.map((v) => v.id)));
  const [reviewed, setReviewed] = useState(Boolean(initialSpec || outcome?.spec) && !spec.uncertain?.some((u) => u.item.startsWith('task.')));
  const [editing, setEditing] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement | null>(null);
  const parsed = parseEdgeText(text);
  const errors = 'errors' in parsed ? parsed.errors : [];
  const reason = entryBlockedReason(spec, reviewed, errors.length > 0);
  const drawing = graphDrawing(spec.graph, layout);
  if (editing) return <GraphEditScreen initial={editorFromGraph(spec.graph, layout)} initialAspect={layout.aspect}
    photo={photos[0]?.image ?? null} runner={runner} decode={async (data) => (await decodeImage(data)).original}
    onBack={() => setEditing(false)} onDone={(graph, nextLayout) => {
      setSpec(entryGraph(spec, graph)); setText(formatEdgeText(graph)); setLayout(nextLayout); setEditing(false); setError('');
    }}/>;
  const submit = (next?: ProblemDestination) => {
    if (busy || reason) return;
    try { onDone(confirmProblem(spec, {}), layout, next); } catch { setError(m.invalid); }
  };
  return <div className={`screen solution-screen entry-screen${photos.length ? '' : ' no-photo'}`}>
    {photos.length > 0 && <><div className="photo-strip entry-photos" aria-label={problemVi.source}>
      {photos.map((photo, page) => <button key={page} aria-label={`${m.zoom} · ${problemVi.page(page)}`} onClick={() => setZoom(page)}>
        <img src={photo.image} alt={problemVi.page(page)}/></button>)}
    </div><div className="scrim" aria-hidden="true"/></>}
    <div className="sheet"><div className="sheet-handle" aria-hidden="true"/><Topbar title={m.title} onBack={onBack}/><div className="sheet-body">
    <p className="lead">{photos.length ? m.photoHint : m.manualHint}</p>
    {outcome && questionText(outcome) && <p>{questionText(outcome)}</p>}
    {photos.length > 0 && (onEditPhotos || onRotatePhoto) && <details className="entry-photo-tools"><summary>{m.changePhoto}</summary>
      {photos.map((photo, page) => <div className="entry-photo" key={page}>
        <span>{problemVi.page(page)}</span><div className="entry-photo-actions">{onEditPhotos && <button className="btn btn-ghost" disabled={busy} onClick={onEditPhotos}>{m.changePhoto}</button>}
          {onRotatePhoto && <button className="btn btn-ghost" disabled={busy} onClick={() => onRotatePhoto(page)}>{m.rotate}</button>}</div>
      </div>)}
    </details>}
    <section className="problem-form">
      <label>{m.edges}<textarea ref={input} inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text}
        aria-invalid={errors.length > 0} aria-describedby="edge-help edge-errors" onChange={(e) => {
          const value = e.target.value; setText(value); setError('');
          const result = parseEdgeText(value);
          if ('graph' in result) {
            setSpec(entryGraph(spec, result.graph));
            const positions = autoLayout(result.graph, result.order);
            // Keep dragged positions by label while new vertices receive deterministic positions.
            const sameVertices = spec.graph.vertices.length === result.graph.vertices.length && spec.graph.vertices.every((v, i) => v.label === result.graph.vertices[i]?.label);
            setLayout({ aspect: sameVertices ? layout.aspect : 1, vertices: positions.vertices.map((p) => {
              const oldVertex = spec.graph.vertices.find((v) => v.label === result.graph.vertices.find((v) => v.id === p.id)?.label);
              const old = layout.vertices.find((v) => v.id === oldVertex?.id);
              return sameVertices && old ? { ...old, id: p.id } : p;
            }) });
          }
        }}/></label><p id="edge-help" className="text-xs muted">{m.hint}</p>
      <div id="edge-errors" aria-live="polite">{errors.map((issue, i) => <div className="entry-error" key={i}>
        <p>{issue.message} <button className="btn btn-ghost" onClick={() => { input.current?.focus(); input.current?.setSelectionRange(issue.start, issue.end); }}>{m.errorAt(issue.start, issue.end)}</button></p>
        <pre>{text.slice(0, issue.start)}<mark>{text.slice(issue.start, issue.end)}</mark>{text.slice(issue.end)}</pre>
      </div>)}</div>
    </section>
    <EntryTaskForm spec={spec} reviewed={reviewed} onChange={(next) => { setSpec(next); if (next.task !== spec.task) setReviewed(true); }}/>
    <details className="entry-graph-tools"><summary>{m.previewGraph}</summary>
      {!errors.length && <svg className="problem-graph" viewBox={drawing.viewBox} role="img" aria-label={m.graph}>
        {drawing.edges.map((e) => <g key={e.id}><path d={e.path}/><text x={e.labelX} y={e.labelY - 8}>{[e.name, e.w].filter((v) => v !== undefined).join(' · ')}</text></g>)}
        {drawing.vertices.map((v) => <g key={v.id}><circle cx={v.x} cy={v.y} r="17"/><text x={v.x} y={v.y + 5}>{v.label}</text></g>)}
      </svg>}
      <button className="btn btn-outline" disabled={busy || errors.length > 0} onClick={() => setEditing(true)}>{m.edit}</button>
    </details>
    {(spec.uncertain ?? []).map((q) => <section className="question-card" key={q.item}><p>{confirmationQuestionText(spec, q.item)}</p>
      {q.candidates.map((value, i) => <button className="btn btn-outline" key={i} onClick={() => {
        try {
          const next = applyConfirmation(spec, { [q.item]: value }); setSpec(next); setText(formatEdgeText(next.graph));
          if (q.item.startsWith('task.')) setReviewed(true);
        } catch { setError(m.invalid); }
      }}>{confirmationCandidateText(spec, q.item, value)}</button>)}
    </section>)}
    {reason && <p role="status">{reason}</p>}{error && <p role="alert">{error}</p>}
  </div><Actions><div className="photo-confirm-actions">
    <button className="btn btn-primary btn-block" disabled={busy || !!reason} onClick={() => submit()}>{m.solve}</button>
  </div></Actions></div>
    {zoom !== null && photos[zoom] && <div className="entry-zoom" role="dialog" aria-modal="true" aria-label={m.zoom} onKeyDown={(e) => { if (e.key === 'Escape') setZoom(null); }}>
      <button autoFocus className="btn btn-outline" onClick={() => setZoom(null)}>{m.close}</button><img src={photos[zoom]!.image} alt={problemVi.source}/>
    </div>}
  </div>;
}
