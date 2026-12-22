import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error { constructor(public status: number, message: string, public warning?: string) { super(message); } }
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/ops${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch { throw new ApiError(0, 'No connection to the server. Check your network.'); }
  const json: any = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login' && path !== '/me') dispatchEvent(new Event('signed-out'));
  if (!r.ok) throw new ApiError(r.status, json.error ?? json.warning ?? 'Something went wrong. Try again.', json.warning);
  return json;
}
/** Loads now and then every few seconds. Late answers for an old path are dropped. */
export function useLive<T>(path: string | null, everyMs = 0) {
  const [state, set] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  const latest = useRef(path);
  latest.current = path;
  const load = useCallback(async () => {
    if (!path) return;
    try { const data = await api<T>(path); if (latest.current === path) set({ path, data, error: null }); }
    catch (e) { if (latest.current === path) set((s) => ({ path, data: s.path === path ? s.data : null, error: (e as Error).message })); }
  }, [path]);
  useEffect(() => {
    void load();
    if (!everyMs) return;
    const t = setInterval(() => { if (!document.hidden) void load(); }, everyMs);
    return () => clearInterval(t);
  }, [load, everyMs]);
  return { data: state.data, stale: state.path !== path, error: state.error, reload: load };
}
