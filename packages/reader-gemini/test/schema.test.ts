import { expect, it } from 'vitest';
import { TaskDraftSchema } from '@mathtwin/reader';
import { problemResponseSchema, unsupportedTaskType } from '../src/schema.js';
import { GeminiVisionReader } from '../src/index.js';

it('sends per-task requirements as anyOf (the API ignores oneOf) and pins the unsupported branch', () => {
  expect(JSON.stringify(problemResponseSchema)).not.toContain('oneOf');
  const task = (problemResponseSchema as { properties: { question: { properties: { task: { anyOf: { properties: { type: { enum?: string[] } }; required: string[] }[] } } } } })
    .properties.question.properties.task;
  const byType = new Map(task.anyOf.map((branch) => [branch.properties.type.enum?.[0], branch.required]));
  expect(byType.get('shortest_path')).toEqual(['type', 'from', 'to']);
  expect(byType.get('postman')).toEqual(['type', 'start']);
  expect(task.anyOf.every((branch) => branch.properties.type.enum?.length === 1)).toBe(true);
  expect(byType.has(unsupportedTaskType)).toBe(true);
  expect(TaskDraftSchema.safeParse({ type: unsupportedTaskType }).success).toBe(true);
  expect(TaskDraftSchema.safeParse({ type: 'shortest_path', rawText: 'A đến D' }).success).toBe(false);
});

it('accepts Gemini keys containing dots', async () => {
  let sent = '';
  const reader = new GeminiVisionReader({ apiKey: 'AQ.Ab8-key_1', encodeJpeg: async () => 'AA==',
    fetch: async (_url, request) => { sent = request.headers['x-goog-api-key'] ?? ''; return { status: 503, json: async () => ({}) }; },
    runtime: { now: () => 0, controller: () => new AbortController(), schedule: () => () => {} } });
  await expect(reader.read([{ pixels: new Uint8ClampedArray(4), width: 1, height: 1 }], 'edges')).rejects.toMatchObject({ code: 'server' });
  expect(sent).toBe('AQ.Ab8-key_1');
});
