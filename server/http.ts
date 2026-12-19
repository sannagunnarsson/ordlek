// Errors + tiny input validation helpers (no schema library needed for this size).
export class HttpError extends Error {
  status: number;
  code: string;
  detail?: unknown;
  constructor(status: number, code: string, detail?: unknown) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export const bad = (code: string, detail?: unknown) => new HttpError(400, code, detail);
export const forbidden = (code = 'forbidden') => new HttpError(403, code);
export const notFound = (code = 'not_found') => new HttpError(404, code);
export const conflict = (code: string, detail?: unknown) => new HttpError(409, code, detail);

type Body = Record<string, unknown>;

export function str(body: Body, key: string, opts: { min?: number; max: number; optional?: boolean; trim?: boolean } ): string {
  const v = body[key];
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return '';
    throw bad('missing_field', { field: key });
  }
  if (typeof v !== 'string') throw bad('invalid_field', { field: key });
  const s = opts.trim === false ? v : v.trim().replace(/\u0000/g, '');
  if (s.length < (opts.min ?? 1) || s.length > opts.max) throw bad('invalid_length', { field: key, min: opts.min ?? 1, max: opts.max });
  return s;
}

export function oneOf<T extends string>(body: Body, key: string, values: readonly T[], optional = false): T | undefined {
  const v = body[key];
  if (v === undefined && optional) return undefined;
  if (typeof v !== 'string' || !values.includes(v as T)) throw bad('invalid_field', { field: key });
  return v as T;
}

export function bool(body: Body, key: string): boolean | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw bad('invalid_field', { field: key });
  return v;
}

export async function readJson(req: Request): Promise<Body> {
  const LIMIT = 32_000;
  if (Number(req.headers.get('content-length') ?? 0) > LIMIT) throw new HttpError(413, 'payload_too_large');
  // Content-Length can be absent (chunked), so also enforce the limit while reading the stream.
  let text = '';
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) {
        await reader.cancel();
        throw new HttpError(413, 'payload_too_large');
      }
      chunks.push(value);
    }
    text = new TextDecoder().decode(Buffer.concat(chunks));
  }
  try {
    const b = JSON.parse(text);
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Body) : {};
  } catch {
    return {};
  }
}
