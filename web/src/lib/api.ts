import { tr, trs } from './i18n';

/** Typed fetch wrapper. Same-origin cookies, anti-CSRF header, readable error messages (in the interface language). */
export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, isForm = false): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: { 'X-Requested-With': 'peer-organ-web', ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (isForm ? (body as FormData) : JSON.stringify(body)) : undefined,
  });
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const err = data?.error;
    let msg = err?.message ?? tr("Request failed ({0})", res.status);
    const details = err?.details;
    if (details?.fieldErrors) {
      const fe = Object.entries(details.fieldErrors as Record<string, string[]>).map(([k, v]) => `${k}: ${v.join(', ')}`);
      if (fe.length) msg += ` — ${fe.join('; ')}`;
    } else if (Array.isArray(details)) msg += ` — ${details.join('; ')}`;
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new CustomEvent('po:unauthorized'));
    throw new ApiError(res.status, trs(msg), details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(p: string) => request<T>('GET', p),
  post: <T = any>(p: string, b: unknown = {}) => request<T>('POST', p, b),
  patch: <T = any>(p: string, b: unknown = {}) => request<T>('PATCH', p, b),
  del: <T = any>(p: string) => request<T>('DELETE', p),
  upload: <T = any>(p: string, form: FormData) => request<T>('POST', p, form, true),
};

export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};
