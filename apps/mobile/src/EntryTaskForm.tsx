import React, { useState } from 'react';
import type { ProblemSpec, Task } from '@mathtwin/core';
import { defaultTask } from './ProblemForm.js';
import { StatementForm } from './StatementForm.js';
import { entryVi as m } from './entry.vi.js';
import { problemVi } from './problem.vi.js';

function DegreeSequenceInput({ task, onChange }: { task: Extract<Task, { type: 'degree_sequence' }>; onChange: (task: Task) => void }) {
  const [text, setText] = useState(task.sequence.join(', '));
  return <label>{problemVi.sequence}<input value={text} onChange={(e) => {
    setText(e.target.value); onChange({ ...task, sequence: e.target.value.split(/[,;\s]+/u).filter(Boolean).map(Number) });
  }}/></label>;
}

export function EntryTaskForm({ spec, reviewed, onChange }: {
  spec: ProblemSpec; reviewed: boolean; onChange: (spec: ProblemSpec) => void;
}) {
  const task = spec.task;
  const update = (next: Task) => onChange({ ...spec, task: next,
    uncertain: (spec.uncertain ?? []).filter((u) => !u.item.startsWith('task.')) });
  const choices = <T extends string>(label: string, values: readonly T[], selected: string, name: (v: T) => string, choose: (v: T) => void) =>
    <div role="group" aria-label={label} className="entry-chips">{values.map((value) => <button type="button" className="chip" key={value}
      aria-pressed={selected === value} onClick={() => choose(value)}>{name(value)}</button>)}</div>;
  const taskButtons = (types: Task['type'][]) => choices(problemVi.task, types, reviewed ? task.type : '', (v) => m.tasks[v], (v) => update(defaultTask(v)));
  const field = (key: 'from' | 'to' | 'start' | 'end', required = false) => {
    const selected = key in task ? String((task as unknown as Record<string, unknown>)[key] ?? '') : '';
    const set = (id: string) => {
      const next = { ...task } as unknown as Record<string, unknown>;
      if (!id && !required) delete next[key]; else next[key] = id;
      update(next as unknown as Task);
    };
    return <div><span>{problemVi[key]}</span><div role="group" aria-label={problemVi[key]} className="entry-chips">
      {!required && <button className="chip" aria-pressed={!selected} onClick={() => set('')}>{m.optional}</button>}
      {spec.graph.vertices.map((v) => <button className="chip" key={v.id} aria-pressed={selected === v.id} onClick={() => set(v.id)}>{v.label}</button>)}
    </div></div>;
  };
  return <div className="problem-form entry-task">
    <span className="field-label">{m.question}</span>{taskButtons(['shortest_path', 'euler', 'hamilton', 'degree', 'tsp'])}
    <details open={reviewed && ['elements', 'path', 'connectivity', 'postman', 'degree_sequence', 'statements'].includes(task.type) ? true : undefined}>
      <summary className="chip">{m.moreTasks}</summary>{taskButtons(['elements', 'path', 'connectivity', 'postman', 'degree_sequence', 'statements'])}
    </details>
    {reviewed && <>
      {(task.type === 'path' || task.type === 'shortest_path') && <>{field('from', true)}{field('to', true)}</>}
      {['euler', 'hamilton', 'tsp', 'postman'].includes(task.type) && field('start', task.type === 'postman')}
      {task.type === 'hamilton' && task.want === 'path' && field('end')}
      {(task.type === 'euler' || task.type === 'hamilton') && choices(problemVi.want,
        task.type === 'euler' ? ['any', 'path', 'circuit'] as const : ['path', 'cycle'] as const,
        task.want, (v) => v === 'any' ? problemVi.any : v === 'path' ? problemVi.path : problemVi.circuit,
        (want) => {
          const next = { ...task, want } as Task;
          if (next.type === 'hamilton' && next.want === 'cycle') delete next.end;
          update(next);
        })}
      {task.type === 'tsp' && choices(problemVi.method, ['nearest_neighbor', 'optimal', 'both'] as const,
        task.method, (v) => problemVi[v], (method) => update({ ...task, method }))}
      {task.type === 'degree' && <div><span>{m.degreeVertices}</span><div role="group" aria-label={m.degreeVertices} className="entry-chips">
        <button className="chip" aria-pressed={!task.vertices?.length} onClick={() => update({ type: 'degree' })}>{m.all}</button>
        {spec.graph.vertices.map((v) => <button className="chip" key={v.id} aria-pressed={task.vertices?.includes(v.id) ?? false} onClick={() => {
          const vertices = task.vertices?.includes(v.id) ? task.vertices.filter((id) => id !== v.id) : [...(task.vertices ?? []), v.id];
          update({ type: 'degree', ...(vertices.length ? { vertices } : {}) });
        }}>{v.label}</button>)}
      </div></div>}
    </>}
    <details open={reviewed && ['degree_sequence', 'statements'].includes(task.type) ? true : undefined}><summary>{m.more}</summary>
      {reviewed && task.type === 'degree_sequence' && <>
        <DegreeSequenceInput task={task} onChange={update}/>
        <label><input type="checkbox" checked={task.simple} onChange={(e) => update({ ...task, simple: e.target.checked })}/>{problemVi.simple}</label>
      </>}
      {reviewed && task.type === 'statements' && <StatementForm graph={spec.graph} items={task.items} onChange={(items) => update({ type: 'statements', items })}/>}
      <span>{m.format}</span>{choices(m.format, Object.keys(problemVi.formats) as ProblemSpec['questionFormat'][], spec.questionFormat,
        (v) => problemVi.formats[v], (questionFormat) => onChange({ ...spec, questionFormat,
          uncertain: (spec.uncertain ?? []).filter((u) => u.item !== 'questionFormat') }))}
    </details>
  </div>;
}
