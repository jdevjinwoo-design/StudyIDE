import { useSlideStore } from '@/store/useSlideStore';

export const logger = {
  info: (msg: string, data?: any) => useSlideStore.getState().addLog('info', msg, data),
  success: (msg: string, data?: any) => useSlideStore.getState().addLog('success', msg, data),
  warn: (msg: string, data?: any) => useSlideStore.getState().addLog('warn', msg, data),
  error: (msg: string, data?: any) => useSlideStore.getState().addLog('error', msg, data),
};
