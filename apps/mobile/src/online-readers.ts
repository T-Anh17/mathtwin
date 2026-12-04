import { readProblem } from '@mathtwin/reader';
import type { PreparedImage, ReadUsage, TextReader, VisionReader } from '@mathtwin/reader';
import { GeminiCancelledError, GeminiReadError, GeminiTextReader, GeminiVisionReader, OnlineFirstReader } from '@mathtwin/reader-gemini';
import type { Readers } from './flow/reading.js';
import type { OnlineAccess } from './online-access.js';

export function encodeOnlineJpeg(image: PreparedImage): Promise<string> {
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  try {
    const ctx = canvas.getContext('2d'); if (!ctx) throw new GeminiReadError('bad_response');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);
    return Promise.resolve(canvas.toDataURL('image/jpeg', .9).split(',')[1]!);
  } finally { canvas.width = 0; canvas.height = 0; }
}
export function withOnlineReaders(offline: Readers, access: OnlineAccess, encodeJpeg = encodeOnlineJpeg,
  h2Available: () => Promise<boolean> = async () => false): Readers {
  const online: TextReader = { engine: 'gemini', wholePage: true, readLines: async (images, signal, options) => {
    const config = access.options(encodeJpeg);
    try {
      if (await h2Available()) config.offlineH2 = { engine: 'h2', wholePage: true, readLines: async (...args) => {
        const result = await offline.text.readLines(...args);
        // Native verification can invalidate a stale h2 ready marker and select h instead.
        if (result.usage.engine !== 'h2' && !result.usage.engine.includes('hw-h2')) throw new GeminiReadError('bad_response');
        return result;
      } };
    } catch { /* Optional corroboration must not block Gemini. */ }
    return new GeminiTextReader(config).readLines(images, signal, options);
  } };
  const routed = new OnlineFirstReader({ online, offline: offline.text, state: () => ({
    enabled: access.available(), hasKey: access.snapshot().hasKey, connected: access.snapshot().connected,
  }) });
  const text: TextReader = { engine: routed.engine, wholePage: true, readLines: async (images, signal, options) => {
    const reason = access.reason();
    const result = await routed.readLines(images, signal, options);
    return { ...result, usage: { ...result.usage, ...(reason ? { routingReason: reason } : {}) } };
  } };
  const { figure: _figure, activity: _activity, ...local } = offline;
  return { ...local, text, onlineProblem: () => access.available(), onlineReason: () => access.reason(),
    problem: async (images, signal) => {
      if (!access.available()) throw new GeminiReadError('offline');
      const reader = new GeminiVisionReader(access.options(encodeJpeg));
      // readProblem deliberately masks adapter errors. Capture only the typed code for the UI.
      let failure: GeminiReadError | undefined;
      const guarded: VisionReader = { engine: reader.engine, read: async (...args) => {
        try { return await reader.read(...args); }
        catch (error) {
          if (signal?.aborted || error instanceof GeminiCancelledError) throw error;
          failure = error instanceof GeminiReadError ? error : new GeminiReadError('bad_response'); throw failure;
        }
      } };
      const outcome = await readProblem(images, { reader: guarded, passes: 2, ...(signal ? { signal } : {}) });
      if (failure) throw failure;
      if (!outcome.drafts.length || outcome.issues.some((issue) => issue.code === 'read_failed')) throw new GeminiReadError('bad_response');
      return outcome;
    },
    // Online problem reading needs no local B model/server lease or optional offline figure pass.
    activity: async () => {},
  };
}

export type PageReaderUsage = Pick<ReadUsage, 'engine' | 'fallbackReason' | 'gemini' | 'routingReason'>;
