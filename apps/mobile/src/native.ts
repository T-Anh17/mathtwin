import { registerPlugin } from '@capacitor/core';
import type { HttpTransport, MobilePlugin } from './contracts.js';
import type { OnlineKeyPlugin } from './online-access.js';

export const mobile = registerPlugin<MobilePlugin & OnlineKeyPlugin>('MathTwin');
export const transport: HttpTransport = {
  post: (options) => mobile.post(options),
};
