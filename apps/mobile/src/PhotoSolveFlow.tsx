import React, { useEffect, useRef, useState } from 'react';
import { Hash, CircleDashed, GitFork, Info, Keyboard, LoaderCircle, Mail, Plane, Route, Spline, Waypoints, WifiOff, X } from 'lucide-react';
import type { ProblemSpec, Task } from '@mathtwin/core';
import { validateSpec } from '@mathtwin/core';
import type { ReadOutcome } from '@mathtwin/reader';
import type { PhotoStore } from './flow/store.js';
import type { Session, SessionEvent } from './flow/types.js';
import type { Readers } from './flow/reading.js';
import { readProblemPages } from './flow/reading.js';
import { autoSolveFailure } from './flow/auto-solve.js';
import { fileDataUrl } from './capture.js';
import { decodeImage } from './images.js';
import { defaultTask } from './ProblemForm.js';
import { problemVi } from './problem.vi.js';
import { autoSolveVi as m } from './auto-solve.vi.js';
import './camera.css';
import './photo-solve.css';

/** Coordinates are normalized reader evidence, never a graph layout inferred by the UI. */
export function ReadingTrace({ outcome }: { outcome?: ReadOutcome }) {
  const draft = outcome?.drafts[0];
  const boxValid = (box: number[] | undefined): box is [number, number, number, number] => !!box && box.length === 4
    && box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && box[2]! > box[0]! && box[3]! > box[1]!;
  const vertices = draft?.vertices.flatMap((v) => boxValid(v.box) ? [{ label: v.label,
    x: (v.box[0] + v.box[2]) / 2, y: (v.box[1] + v.box[3]) / 2, r: Math.max(v.box[2] - v.box[0], v.box[3] - v.box[1]) / 2 }] : []) ?? [];
  if (!vertices.length) return null;
  return <svg className="trace" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
    {draft?.edges.map((e, i) => {
      const a = vertices.find((v) => v.label === e.u), b = vertices.find((v) => v.label === e.v);
      return a && b ? <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}/> : null;
    })}
    {vertices.map((v, i) => <circle key={i} cx={v.x} cy={v.y} r={v.r}/>)}
  </svg>;
}

const taskChoices = [
  ['shortest_path', Route], ['euler', CircleDashed], ['hamilton', Waypoints], ['degree', Hash],
  ['tsp', Plane], ['postman', Mail], ['connectivity', GitFork], ['elements', Spline],
] as const;
export function AskTask({ spec, seen, busy, onSolve }: { spec: ProblemSpec; seen?: string; busy: boolean; onSolve: (task: Task) => void }) {
  const [task, setTask] = useState(spec.task);
  const valid = validateSpec({ ...spec, task, uncertain: [] }).ok;
  const chips = (field: 'from' | 'to' | 'start', optional = false) => <div className="task-parameter">
    <span>{problemVi[field]}</span><div className="entry-chips" role="group" aria-label={problemVi[field]}>
      {optional && <button className="chip" aria-pressed={!(field in task)} disabled={busy} onClick={() => {
        const next = { ...task }; delete (next as { start?: string }).start; setTask(next);
      }}>{problemVi.any}</button>}
      {spec.graph.vertices.map((v) => <button key={v.id} className="chip" disabled={busy}
        aria-pressed={field in task && (task as unknown as Record<string, unknown>)[field] === v.id}
        onClick={() => setTask({ ...task, [field]: v.id })}>{v.label}</button>)}
    </div></div>;
  return <section className="sheet task-sheet" aria-label={m.ask}>
    <div className="sheet-handle"/><h2>{m.ask}</h2><p className="lead">{m.askHelp}</p>
    <div className="choice">{taskChoices.map(([type, Icon]) => <button key={type} disabled={busy} aria-pressed={task.type === type}
      onClick={() => setTask(type === 'euler' ? { type, want: 'circuit' } : defaultTask(type))}><Icon aria-hidden="true"/>{m.tasks[type]}</button>)}</div>
    {(task.type === 'shortest_path' || task.type === 'path') && <>{chips('from')}{chips('to')}</>}
    {['euler', 'hamilton', 'tsp', 'postman'].includes(task.type) && chips('start', task.type !== 'postman')}
    {seen && <div className="note"><Info aria-hidden="true"/><span>{m.seen(seen)}</span></div>}
    <button className="btn btn-primary btn-block" disabled={busy || !valid} onClick={() => onSolve(task)}>{m.solve}</button>
  </section>;
}

export function PhotoSolveFlow({ session: s, busy, readers, photoStore, preview, onEvent, onBack, onManual, onSettings }: {
  session: Session; busy: boolean; readers?: Readers; photoStore?: PhotoStore; preview: boolean;
  onEvent: (event: SessionEvent) => void | Promise<void>; onBack: () => void; onManual: () => void; onSettings?: () => void;
}) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [failure, setFailure] = useState(false);
  const [page, setPage] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const current = useRef(s); current.current = s;
  const photoKey = s.problemPhotos.map((p) => p.id).join(',');
  const send = async (event: SessionEvent) => { try { setFailure(false); await onEvent(event); } catch { setFailure(true); } };
  useEffect(() => {
    let live = true;
    void Promise.all(s.problemPhotos.map((p) => photoStore?.url(p.id) ?? Promise.reject())).then((urls) => { if (live) setPhotos(urls); })
      .catch(() => { if (live) setFailure(true); });
    return () => { live = false; };
  }, [photoKey, photoStore]);
  useEffect(() => {
    if (s.stage === 'problem_confirm' && !s.autoSolve && !busy) {
      void send(readers?.onlineProblem?.() ? { type: 'problem_read_request' }
        : { type: 'auto_failed', reason: autoSolveFailure(readers?.onlineReason?.() ?? 'no_key') });
    }
  }, [s.stage, s.autoSolve, busy, readers]);
  useEffect(() => {
    if (s.stage !== 'problem_reading' || !photoStore || !readers) return;
    const controller = new AbortController(); abort.current = controller;
    let live = true;
    void (async () => {
      try {
        if (!readers.onlineProblem?.()) {
          await send({ type: 'auto_failed', reason: autoSolveFailure(readers.onlineReason?.() ?? 'no_key') }); return;
        }
        const outcome = await readProblemPages({ count: s.problemPhotos.length, readers, signal: controller.signal,
          saved: s.problemPages ?? [], progress: (p) => { if (live) setPage(p.page); },
          load: async (page) => {
            const blob = await (await fetch(await photoStore.url(s.problemPhotos[page]!.id))).blob();
            return (await decodeImage(await fileDataUrl(new File([blob], 'photo', { type: blob.type })))).original;
          }, checkpoint: async (reading) => { if (live && !controller.signal.aborted) await onEvent({ type: 'problem_page', reading }); },
        });
        if (live && !controller.signal.aborted) await onEvent({ type: 'auto_solved', outcome, ms: current.current.timings.problemRead ?? outcome.usage.latencyMs });
      } catch (error) {
        if (live && !controller.signal.aborted) await send({ type: 'auto_failed', reason: autoSolveFailure(error) });
      }
    })();
    return () => { live = false; controller.abort(); };
  }, [s.id, s.stage, photoKey, readers, photoStore]);
  const cancel = () => {
    if (busy) return;
    abort.current?.abort();
    void (async () => { if (s.stage === 'problem_reading') await send({ type: 'problem_read_cancel' }); onBack(); })();
  };
  const outcome = s.problemPages?.find((p) => p.page === page)?.outcome;
  const graph = outcome?.graph;
  const decision = s.autoSolve;
  const reading = s.stage === 'problem_reading';
  const manual = decision?.kind === 'manual' ? decision : undefined;
  return <main className={`cam photo-solve${decision?.kind === 'ask_task' ? ' asking-task' : ''}`} data-stage={s.stage}>
    <div className="cam-view"><div className="cam-photo"><div className="read-photo" style={{
      aspectRatio: `${s.problemPhotos[page]?.width ?? 1} / ${s.problemPhotos[page]?.height ?? 1}`,
      width: `min(100%, calc((100dvh - 180px) * ${(s.problemPhotos[page]?.width ?? 1) / (s.problemPhotos[page]?.height ?? 1)}))`,
    }}>
      {photos[page] && <img src={photos[page]} alt={m.photo}/>}{reading && <ReadingTrace {...(outcome ? { outcome } : {})}/>}
    </div></div><div className="cam-dim"/>
      {reading && <><div className="frame" aria-hidden="true"><i/><i/><i/><i/></div><div className="scan-line" aria-hidden="true"/></>}
    </div>
    <div className="cam-top"><button className="icon-btn" aria-label={m.cancel} disabled={busy} onClick={cancel}><X aria-hidden="true"/></button>
      {preview && <span className="cam-preview">{m.preview}</span>}</div>
    {reading && <section className="sheet read-sheet" aria-label={m.reading}><div className="sheet-handle"/>
      <div className="read-row"><span className="spinner"><LoaderCircle aria-hidden="true"/></span><div><h2>{m.reading}</h2>
        <p role="status">{graph ? m.found(graph.vertices.length, graph.edges.length) : m.readingImage}</p></div></div>
      <div className="read-steps" aria-label={m.phases.join(' · ')}>{m.phases.map((label, i) => <span key={label} className={i === (graph ? 1 : 0) ? 'now' : graph && i === 0 ? 'done' : ''}><i/><span>{label}</span></span>)}</div>
    </section>}
    {decision?.kind === 'ask_task' && <AskTask spec={decision.spec} {...(decision.seen ? { seen: decision.seen } : {})} busy={busy}
      onSolve={(task) => void send({ type: 'auto_task', task })}/>}
    {manual && <section className="sheet read-sheet" aria-label={m.failed}><div className="sheet-handle"/><div className="err-icon"><WifiOff aria-hidden="true"/></div>
      <h2>{m.failed}</h2><p className="lead" role="status">{m.reasons[manual.reason]}</p>
      <button className="btn btn-primary btn-block" disabled={busy} onClick={() => void send(readers?.onlineProblem?.()
        ? { type: 'problem_read_request' } : { type: 'auto_failed', reason: autoSolveFailure(readers?.onlineReason?.() ?? 'no_key') })}>{m.retry}</button>
      {manual.reason === 'no_key' && onSettings && <button className="btn btn-outline btn-block" disabled={busy} onClick={onSettings}>{m.settings}</button>}
      <button className="btn btn-outline btn-block" disabled={busy} onClick={onManual}><Keyboard aria-hidden="true"/>{m.manual}</button>
    </section>}
    {failure && <p role="alert" className="cam-notice">{m.reasons.storage}</p>}
  </main>;
}
