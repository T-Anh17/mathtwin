declare const __MATHTWIN_DEFAULT_GEMINI_KEY__: string | undefined;

/** Gemini key from apps/mobile/.env.local, baked in at build time; empty when the file has none. Native builds only. */
export const defaultGeminiKey: string = typeof __MATHTWIN_DEFAULT_GEMINI_KEY__ === 'string' ? __MATHTWIN_DEFAULT_GEMINI_KEY__ : '';
