export class ApiError extends Error {
  status: number;
  code: string;
  detail: unknown;
  constructor(status: number, code: string, detail: unknown) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'offline', null);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'server_error', data?.detail ?? null);
  return data as T;
}

// ---------------------------------------------------------------------------
// Offline queue for word answers: replayed with idempotency keys when back online.
const QKEY = 'ordlek:queue';
interface Queued { path: string; body: Record<string, unknown> }
export function enqueue(item: Queued) {
  const q: Queued[] = JSON.parse(localStorage.getItem(QKEY) ?? '[]');
  q.push(item);
  localStorage.setItem(QKEY, JSON.stringify(q));
}
export function queuedCount() {
  return (JSON.parse(localStorage.getItem(QKEY) ?? '[]') as Queued[]).length;
}
export async function flushQueue() {
  const q: Queued[] = JSON.parse(localStorage.getItem(QKEY) ?? '[]');
  const left: Queued[] = [];
  for (const item of q) {
    try {
      await api(item.path, { body: item.body });
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) left.push(item); // still offline; keep. Other errors: drop (server already decided).
    }
  }
  localStorage.setItem(QKEY, JSON.stringify(left));
  return q.length - left.length;
}
