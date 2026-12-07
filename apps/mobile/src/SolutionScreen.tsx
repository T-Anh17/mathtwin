import React, { useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, ChevronUp, ClipboardCheck, Pencil, ScanText, X } from 'lucide-react';
import type { Graph, Highlight, SolutionStep } from '@mathtwin/core';
import type { GraphLayout, Session, SessionEvent } from './flow/types.js';
import type { PhotoStore } from './flow/store.js';
import { answerCard } from './flow/answer-card.js';
import { reviseAssumption, sameCandidate } from './flow/assumptions.js';
import { graphDrawing, sessionGraphLayout, solutionGraph } from './flow/graph.js';
import { solutionView } from './flow/view.js';
import { solutionVi as m } from './solution.vi.js';
import './camera.css';
import './solution.css';
import { autoSolveVi } from './auto-solve.vi.js';
import { confirmationQuestionText, confirmationCandidateText } from './problem.vi.js';

export function SolutionGraph({ graph, layout, highlight = {} }: { graph: Graph; layout?: GraphLayout; highlight?: Highlight }) {
  const drawing = graphDrawing(graph, layout);
  return <svg className="graph-svg math solution-graph" viewBox={drawing.viewBox} role="img" aria-label={m.graph}
    style={{ '--solution-font-size': `${drawing.fontSize}px` } as React.CSSProperties}>
    {drawing.edges.map((e) => <g key={e.id} data-edge={e.id}>
      <path d={e.path} className={highlight.edges?.includes(e.id) ? 'hl' : undefined}/>
    </g>)}
    {drawing.edges.map((e) => {
      const label = [e.name, e.w].filter((v) => v !== undefined).join(' · ');
      const width = label.length * drawing.fontSize * 0.7 + 10;
      return label && <g key={e.id} className="edge-label">
        <rect x={e.labelX - width / 2} y={e.labelY - drawing.fontSize * 1.25} width={width} height={drawing.fontSize * 1.3} rx="4"/>
        <text className="w" x={e.labelX} y={e.labelY - drawing.fontSize * 0.6}>{label}</text>
      </g>;
    })}
    {drawing.vertices.map((v) => <g key={v.id} data-vertex={v.id} className={highlight.vertices?.includes(v.id) ? 'selected-vertex' : undefined}>
      <circle cx={v.x} cy={v.y} r={drawing.vertexRadius}/>
      {highlight.circled?.includes(v.id) && <circle className="settled" cx={v.x} cy={v.y} r={drawing.vertexRadius + 6}/>}
      <text x={v.x} y={v.y}>{v.label}</text>
      {highlight.labels && Object.hasOwn(highlight.labels, v.id) && <text className="distance" x={v.x + drawing.vertexRadius + 12} y={v.y + drawing.vertexRadius + 12}>
        {highlight.labels[v.id] === null ? '∞' : highlight.labels[v.id]}</text>}
    </g>)}
  </svg>;
}

export function SolutionSteps({ steps, selected, onSelect }: { steps: SolutionStep[]; selected?: number; onSelect: (index: number) => void }) {
  return <ol className="solution-steps">{steps.map((v) => <li className="step-row" key={v.index}><button className="solution-step" aria-pressed={selected === v.index}
    aria-expanded={selected === v.index} onClick={() => onSelect(v.index)}><span className="solution-number math">{v.index}</span>
    <span>{selected === v.index ? v.text : v.text.split(/\n|(?<=\.)\s/)[0]}</span>{selected === v.index ? <ChevronUp aria-hidden="true"/> : <ChevronDown aria-hidden="true"/>}</button></li>)}</ol>;
}

export function WorkEntryChoices({ busy, onWork, onBack }: { busy: boolean; onWork: (source: 'photo' | 'manual') => void; onBack: () => void }) {
  return <div className="solution-input" role="group" aria-label={m.choose}>
    <button className="btn btn-primary btn-block" disabled={busy} onClick={() => onWork('photo')}>{m.photo}</button>
    <button className="btn btn-outline btn-block" disabled={busy} onClick={() => onWork('manual')}>{m.manual}</button>
    <button className="btn btn-ghost btn-block" onClick={onBack}>{m.back}</button>
  </div>;
}

export function AssumptionChoices({ session: s, busy, onEvent }: { session: Session; busy: boolean; onEvent: (event: SessionEvent) => void }) {
  const evidence = s.problemRead?.spec ?? s.spec;
  if (!evidence) return null;
  const count = s.assumed?.length ?? 0;
  return <div className="assumption-choices">{count > 1 && <button className="btn btn-outline btn-block assumption-all" disabled={busy}
    onClick={() => onEvent({ type: 'assumption_confirm_all' })}>{m.confirmAll(count)}</button>}{s.assumed?.map((a) => <div className="assumption-row" key={a.item}>
    <p>{confirmationQuestionText(evidence, a.item)}</p><div className="candidate-chips" role="group" aria-label={confirmationQuestionText(evidence, a.item)}>
      {[a.used, ...a.alternatives].map((value, i) => <button className="chip" key={i} aria-pressed={sameCandidate(value, a.used)}
        disabled={busy || !reviseAssumption(s, a.item, value)} onClick={() => onEvent({ type: 'assumption_choose', item: a.item, value })}>
        {confirmationCandidateText(evidence, a.item, value)}</button>)}
      <button className="btn btn-ghost" disabled={busy} onClick={() => onEvent({ type: 'assumption_confirm', item: a.item })}>{m.confirm}</button>
    </div></div>)}</div>;
}

export function SolutionScreen({ session: s, busy, onBack, onWork, onEditProblem, onEvent, photoStore }: {
  session: Session; busy: boolean; onBack: () => void; onWork: (source: 'photo' | 'manual') => void; onEditProblem?: () => void;
  onEvent?: (event: SessionEvent) => void | Promise<void>; photoStore?: PhotoStore;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false), [snap, setSnap] = useState(1);
  const [photos, setPhotos] = useState<{ id: string; url: string }[]>([]), [zoom, setZoom] = useState<number | null>(null), [scale, setScale] = useState(1);
  const [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const drag = useRef<number | null>(null), pending = useRef(false), dragged = useRef(false);
  const photoKey = s.problemPhotos.map((p) => p.id).join(',');
  useEffect(() => {
    let live = true;
    if (photoStore) void Promise.all(s.problemPhotos.map(async (p) => ({ id: p.id, url: await photoStore.url(p.id) })))
      .then((urls) => { if (live) setPhotos(urls); }).catch(() => { if (live) setError(m.imageError); });
    return () => { live = false; };
  }, [photoKey, photoStore]);
  useEffect(() => { setSelected(null); }, [s.solution]);
  const send = async (event: SessionEvent) => {
    if (!onEvent || busy || pending.current) return;
    pending.current = true; setSaving(true); setError('');
    try { await onEvent(event); } catch { setError(m.saveError); }
    finally { pending.current = false; setSaving(false); }
  };
  if ((!s.specConfirmed && !s.assumed?.length) || !s.spec || !s.solution) return null;
  const data = solutionView(s.spec, s.solution);
  const card = answerCard(s.spec, s.solution), locked = busy || saving;
  const step = selected === null ? [...data.steps].reverse().find((v) => v.highlight) ?? data.steps.at(-1) : data.steps.find((v) => v.index === selected);
  const layout = s.spec.task.type === 'degree_sequence' ? undefined : sessionGraphLayout(s);
  const photo = (page: number) => photos.find((p) => p.id === s.problemPhotos[page]?.id)?.url;
  const assumptions = <AssumptionChoices session={s} busy={locked || !onEvent} onEvent={(event) => void send(event)}/>;
  return <main className={`screen solution-screen${s.problemPhotos.length ? '' : ' no-photo'}`} data-stage="solution">
    {s.problemPhotos.length > 0 && <><div className="photo-strip">{s.problemPhotos.map((p, page) => <button key={p.id} aria-label={`${m.zoom} · ${page + 1}`}
      onClick={() => { setZoom(page); setScale(1); }}>{photo(page) && <img src={photo(page)} alt={m.sourcePhoto}/>}</button>)}<div className="scrim"/></div>
      <div className="cam-top"><button className="icon-btn" aria-label={m.newProblem} disabled={locked} onClick={onBack}><X aria-hidden="true"/></button></div></>}
    <section className="sheet" data-snap={snap} aria-label={m.title}>
      <button className="sheet-grip" aria-label={m.expand} aria-expanded={snap === 0} onClick={() => { if (!dragged.current) setSnap(snap === 0 ? 1 : 0); dragged.current = false; }}
        onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setSnap((n) => Math.max(0, Math.min(2, n + (e.key === 'ArrowUp' ? -1 : 1)))); } }}
        onPointerDown={(e) => { dragged.current = false; drag.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerUp={(e) => { if (drag.current !== null && Math.abs(e.clientY - drag.current) > 24) {
          dragged.current = true;
          setSnap((n) => Math.max(0, Math.min(2, n + (e.clientY < drag.current! ? -1 : 1))));
          e.preventDefault();
        } drag.current = null; }} onPointerCancel={() => { drag.current = null; }}><span className="sheet-handle"/></button>
      <div className="sheet-body">
      <div className="understood"><ScanText aria-hidden="true"/><div className="grow"><b>{m.understood}:</b> {card.question} · {m.graphSize(s.spec.graph.vertices.length, s.spec.graph.edges.length)}</div>
        {onEditProblem && <button className="edit" disabled={locked} onClick={onEditProblem}><Pencil aria-hidden="true"/>{m.edit}</button>}</div>
      {!!s.assumed?.length && <section className="solution-unsure"><h3>{autoSolveVi.unsure}</h3>{assumptions}<p>{autoSolveVi.confirmBeforeGrade}</p></section>}
      <section className="answer"><h2 className="answer-label">{m.answer}</h2><div className="answer-q">{card.question}</div>
        <div className="answer-main math">{card.main}</div>{card.subValue && <div className="answer-sub">{card.subLabel} <b className="math">{card.subValue}</b></div>}
        {card.detail && <details><summary>{m.notes}</summary><p className="solution-answer">{card.detail}</p></details>}</section>
      <div className="graph-card"><SolutionGraph graph={solutionGraph(s.spec, s.solution)} {...(layout ? { layout } : {})} highlight={step?.highlight ?? {}}/>
        <p className="text-xs muted">{m.tap}</p><p className="text-sm" role="status">{selected === null ? m.answer : m.step(selected)}</p></div>
      <section><div className="sec-head"><h3>{m.steps}</h3><span>{m.stepCount(data.steps.length)}</span></div><SolutionSteps steps={data.steps} {...(selected === null ? {} : { selected })}
        onSelect={(index) => setSelected(selected === index ? null : index)}/></section>
      {data.notes.length > 0 && <section><h3 className="section-title">{m.notes}</h3><ul>{data.notes.map((note, i) => <li key={i}>{note}</li>)}</ul></section>}
      {error && <p role="alert">{error}</p>}
      </div><div className="sticky-actions"><button className="btn btn-outline" aria-label={m.newProblem} disabled={locked} onClick={onBack}><Camera aria-hidden="true"/></button>
        <button className="btn btn-primary btn-block" disabled={locked} onClick={() => s.assumed?.length ? setConfirming(true) : onWork('photo')}><ClipboardCheck aria-hidden="true"/>{m.grade}</button></div>
    </section>
    {confirming && <div className="solution-modal" role="dialog" aria-modal="true" aria-label={m.confirmTitle} onKeyDown={(e) => { if (e.key === 'Escape' && !locked) setConfirming(false); }}>
      <section className="sheet confirm-sheet"><button autoFocus className="icon-btn" aria-label={m.close} disabled={locked} onClick={() => setConfirming(false)}><X aria-hidden="true"/></button>
        <h2>{m.confirmTitle}</h2>{assumptions}{error && <p role="alert">{error}</p>}<button className="btn btn-primary btn-block" disabled={locked || !!s.assumed?.length}
          onClick={() => { if (!s.assumed?.length) { setConfirming(false); onWork('photo'); } }}>{m.continue}</button></section></div>}
    {zoom !== null && <div className="solution-modal photo-zoom" role="dialog" aria-modal="true" aria-label={m.zoom} onKeyDown={(e) => { if (e.key === 'Escape') setZoom(null); }}>
      <div className="zoom-tools"><button autoFocus className="btn btn-outline" onClick={() => setZoom(null)}>{m.close}</button>
        <label>{m.zoomLevel}<input type="range" min="1" max="4" step="0.25" value={scale} onChange={(e) => setScale(Number(e.target.value))}/></label></div>
      <div className="zoom-scroll">{photo(zoom) && <img src={photo(zoom)} alt={m.sourcePhoto} style={{ width: `${scale * 100}%`, maxWidth: 'none' }}/>}</div></div>}
  </main>;
}
