import { defaultGeminiModel, GeminiReadError } from '@mathtwin/reader-gemini';
import type { GeminiOptions } from '@mathtwin/reader-gemini';
import type { PreparedImage } from '@mathtwin/reader';

export interface OnlineConfig { apiKey: string; enabled: boolean; consent: boolean }
export interface OnlineKeyStore { read(): Promise<OnlineConfig>; write(config: OnlineConfig): Promise<void> }
export interface OnlineKeyPlugin {
  readOnlineConfig(): Promise<OnlineConfig>;
  writeOnlineConfig(config: OnlineConfig): Promise<void>;
}
export function nativeOnlineStore(plugin: OnlineKeyPlugin): OnlineKeyStore {
  return { read: () => plugin.readOnlineConfig(), write: (config) => plugin.writeOnlineConfig(config) };
}
export type OnlineReason = 'offline' | 'disabled' | 'no_key' | 'consent' | 'storage';
export interface OnlineSnapshot { loaded: boolean; hasKey: boolean; maskedKey: string; enabled: boolean; consent: boolean; connected: boolean; storageError: boolean }
/** Saved credentials are kept outside React, sessions, history and reports. Web previews use memory only. */
export class OnlineAccess {
  #config: OnlineConfig = { apiKey: '', enabled: false, consent: false };
  #loaded = false;
  #storageError = false;
  #connected: boolean;
  #listeners = new Set<() => void>();
  #loading: Promise<void> | undefined;
  constructor(private readonly store: OnlineKeyStore, connected: boolean, private readonly request: typeof fetch = fetch) { this.#connected = connected; }
  snapshot(): OnlineSnapshot {
    const key = this.#config.apiKey;
    return { loaded: this.#loaded, hasKey: !!key, maskedKey: key ? `${key.slice(0, 4)}…${key.length > 7 ? key.slice(-3) : ''}` : '',
      enabled: this.#config.enabled, consent: this.#config.consent, connected: this.#connected, storageError: this.#storageError };
  }
  subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  private changed() { this.#listeners.forEach((listener) => listener()); }
  load(): Promise<void> {
    if (this.#loaded && !this.#storageError) return Promise.resolve();
    return this.#loading ??= (async () => {
      try { this.#config = { ...await this.store.read() }; this.#loaded = true; this.#storageError = false; }
      catch { this.#storageError = true; }
      this.changed();
    })().finally(() => { this.#loading = undefined; });
  }
  setConnected(connected: boolean) { this.#connected = connected; this.changed(); }
  reason(): OnlineReason | undefined {
    if (!this.#loaded || this.#storageError) return 'storage';
    if (!this.#config.apiKey) return 'no_key';
    if (!this.#config.consent) return 'consent';
    if (!this.#config.enabled) return 'disabled';
    if (!this.#connected) return 'offline';
    return undefined;
  }
  available(): boolean { return this.reason() === undefined; }
  private async update(config: OnlineConfig) {
    try { await this.store.write(config); }
    catch { this.#storageError = true; this.changed(); throw new Error('secure_storage'); }
    this.#config = config; this.#loaded = true; this.#storageError = false; this.changed();
  }
  async saveKey(key: string, consent = false) {
    await this.load();
    key = key.trim();
    if (!/^[A-Za-z0-9_-]{8,256}$/.test(key)) throw new GeminiReadError('auth');
    const accepted = this.#config.consent || consent;
    await this.update({ apiKey: key, consent: accepted, enabled: accepted });
  }
  async setEnabled(enabled: boolean, consent = false) {
    await this.load();
    const accepted = this.#config.consent || consent;
    await this.update({ ...this.#config, consent: accepted, enabled: enabled && accepted && !!this.#config.apiKey });
  }
  async removeKey() { await this.load(); await this.update({ ...this.#config, apiKey: '', enabled: false }); }
  options(encodeJpeg: (image: PreparedImage) => Promise<string>): GeminiOptions {
    if (!this.available()) throw new GeminiReadError('offline');
    return { apiKey: this.#config.apiKey, fetch: this.request, encodeJpeg, runtime: {
      now: () => performance.now(), controller: () => new AbortController(),
      schedule: (action, ms) => { const timer = setTimeout(action, ms); return () => clearTimeout(timer); },
    } };
  }
  async checkKey(): Promise<void> {
    await this.load();
    if (!this.#loaded || this.#storageError) throw new Error('secure_storage');
    if (!this.#connected) throw new GeminiReadError('offline');
    if (!this.#config.apiKey) throw new GeminiReadError('auth');
    if (defaultGeminiModel.includes(this.#config.apiKey)) throw new GeminiReadError('bad_response');
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await this.request(`https://generativelanguage.googleapis.com/v1beta/models/${defaultGeminiModel}`, {
        method: 'GET', headers: { 'x-goog-api-key': this.#config.apiKey }, redirect: 'error', signal: controller.signal,
      });
      if ([400, 401, 403].includes(response.status)) throw new GeminiReadError('auth');
      if (response.status === 429) throw new GeminiReadError('quota');
      if (response.status >= 500) throw new GeminiReadError('server');
      if (!response.ok) throw new GeminiReadError('bad_response');
    } catch (error) {
      if (error instanceof GeminiReadError) throw error;
      throw new GeminiReadError(controller.signal.aborted ? 'timeout' : 'offline');
    } finally { clearTimeout(timer); }
  }
}

export function memoryOnlineStore(): OnlineKeyStore {
  let config: OnlineConfig = { apiKey: '', enabled: false, consent: false };
  return { read: async () => ({ ...config }), write: async (next) => { config = { ...next }; } };
}
