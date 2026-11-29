export const SUPA_URL = 'https://xpggpkmqwescbcrnnpod.supabase.co';

export const SUPA_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhwZ2dwa21xd2VzY2Jjcm5ucG9kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA1NjIxMjIsImV4cCI6MjA5NjEzODEyMn0.egPJ4OYOegRKIBV6PHUz_VfRib8g7sVIcNNy_7bFxjg';

export const ASSETS = {
  wallpaper:  `${SUPA_URL}/storage/v1/object/public/wallpaper/mac_wallpaper.png`,
  wallpaper1: `${SUPA_URL}/storage/v1/object/public/wallpaper/mac_wallpaper_1.png`,
  wallpaper2: `${SUPA_URL}/storage/v1/object/public/wallpaper/mac_wallpaper_2.png`,
  wallpaper3: `${SUPA_URL}/storage/v1/object/public/wallpaper/${encodeURIComponent('wallpaper 3 (1).jpg')}`,
  logo:       `${SUPA_URL}/storage/v1/object/public/logo/Gemini_Generated_Image_.png`,
  iconImage:  `${SUPA_URL}/storage/v1/object/public/assets/icon_image.jpg`,
};

const h = (token?: string | null): Record<string, string> => ({
  'Content-Type': 'application/json',
  apikey: SUPA_KEY,
  Authorization: `Bearer ${token ?? SUPA_KEY}`,
});

export const auth = {
  async signIn(email: string, password: string) {
    const r = await fetch(`${SUPA_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: h(),
      body: JSON.stringify({ email, password }),
    });
    return r.json();
  },
  async signOut(token: string) {
    await fetch(`${SUPA_URL}/auth/v1/logout`, { method: 'POST', headers: h(token) });
  },
  async getUser(token: string) {
    const r = await fetch(`${SUPA_URL}/auth/v1/user`, { headers: h(token) });
    return r.json();
  },
  async refresh(refreshToken: string) {
    const r = await fetch(`${SUPA_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: h(),
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    return r.json();
  },
};

/* ── Session auto-refresh ──
   Every db.* call runs through authedFetch(), which (1) proactively refreshes
   the access token if it's about to expire, and (2) on a 401 "JWT expired"
   response retries once with a freshly refreshed token. Only if refresh
   itself fails (refresh token missing/expired) do we surface a session-expired
   state via onSessionExpired, instead of throwing straight to the UI. */

type AuthHandlers = {
  onTokenRefreshed?: (token: string) => void;
  onSessionExpired?: () => void;
};
let handlers: AuthHandlers = {};

export function setAuthHandlers(h: AuthHandlers) {
  handlers = h;
}

function decodeExp(token: string): number | null {
  try {
    const payload = token.split('.')[1];
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const exp = JSON.parse(json).exp;
    return typeof exp === 'number' ? exp : null;
  } catch {
    return null;
  }
}

function isExpiringSoon(token: string, marginSec = 30): boolean {
  const exp = decodeExp(token);
  if (exp == null) return false;
  return Date.now() / 1000 >= exp - marginSec;
}

/** The signed-in user's id (the JWT's `sub`), or null for a malformed token. */
export function tokenUserId(token: string): string | null {
  try {
    const payload = token.split('.')[1];
    const sub = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

let refreshing: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  if (!refreshing) {
    refreshing = (async () => {
      const rt = localStorage.getItem('garage_refresh');
      if (!rt) return null;
      try {
        const res = await auth.refresh(rt);
        if (res.access_token) {
          localStorage.setItem('garage_token', res.access_token);
          if (res.refresh_token) localStorage.setItem('garage_refresh', res.refresh_token);
          handlers.onTokenRefreshed?.(res.access_token);
          return res.access_token as string;
        }
        return null;
      } catch {
        return null;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

/** The stored access token, refreshed first if it is about to expire. For
    long-lived consumers (the realtime socket) that outlive a single token. */
export async function getFreshToken(): Promise<string | null> {
  const token = localStorage.getItem('garage_token');
  if (!token || !isExpiringSoon(token, 60)) return token;
  return (await doRefresh()) ?? token;
}

function isJwtExpiredBody(body: unknown): boolean {
  const msg = ((body as Record<string, string>)?.message || (body as Record<string, string>)?.msg || '').toLowerCase();
  return msg.includes('jwt') || msg.includes('expired');
}

async function authedFetch(url: string, init: RequestInit, token: string, extraHeaders?: Record<string, string>): Promise<Response> {
  let activeToken = token;
  if (isExpiringSoon(activeToken)) {
    const fresh = await doRefresh();
    if (fresh) activeToken = fresh;
  }

  // no-store: never serve REST data from the browser HTTP cache (stale customers/orders/invoices).
  let res = await fetch(url, { ...init, cache: 'no-store', headers: { ...h(activeToken), ...extraHeaders } });

  if (res.status === 401) {
    const body = await res.clone().json().catch(() => ({}));
    if (isJwtExpiredBody(body)) {
      const fresh = await doRefresh();
      if (fresh) {
        res = await fetch(url, { ...init, cache: 'no-store', headers: { ...h(fresh), ...extraHeaders } });
      } else {
        handlers.onSessionExpired?.();
      }
    }
  }

  return res;
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export const storage = {
  async upload(bucket: string, path: string, file: File, token: string): Promise<void> {
    const r = await authedFetch(`${SUPA_URL}/storage/v1/object/${bucket}/${encodePath(path)}`, {
      method: 'POST',
      body: file,
    }, token, { 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'false' });
    if (!r.ok) {
      const e = await r.json().catch(() => ({} as Record<string, string>));
      throw new Error(e.message || e.error || `HTTP ${r.status}`);
    }
  },
  async remove(bucket: string, paths: string[], token: string): Promise<void> {
    const r = await authedFetch(`${SUPA_URL}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      body: JSON.stringify({ prefixes: paths }),
    }, token);
    if (!r.ok) {
      const e = await r.json().catch(() => ({} as Record<string, string>));
      throw new Error(e.message || e.error || `HTTP ${r.status}`);
    }
  },
  async createSignedUrl(bucket: string, path: string, token: string, expiresIn = 60): Promise<string> {
    const r = await authedFetch(`${SUPA_URL}/storage/v1/object/sign/${bucket}/${encodePath(path)}`, {
      method: 'POST',
      body: JSON.stringify({ expiresIn }),
    }, token);
    const j = await r.json();
    if (!r.ok) throw new Error(j.message || j.error || `HTTP ${r.status}`);
    return `${SUPA_URL}/storage/v1${j.signedURL}`;
  },
};

export const db = {
  async get(table: string, token: string) {
    const r = await authedFetch(`${SUPA_URL}/rest/v1/${table}?select=*`, {}, token);
    const j = await r.json();
    if (!r.ok) console.error(`[Supabase] get("${table}") HTTP ${r.status}:`, j);
    return j;
  },
  /** The rows with these ids as they are stored right now. Throws on any error. */
  async getByIds(table: string, ids: string[], token: string): Promise<unknown[]> {
    const liste = ids.map((id) => `"${id}"`).join(',');
    const r = await authedFetch(`${SUPA_URL}/rest/v1/${table}?select=*&id=in.(${encodeURIComponent(liste)})`, {}, token);
    const j = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(j)) throw new Error((j as Record<string, string> | null)?.message || `HTTP ${r.status}`);
    return j;
  },
  /** POST + resolution=merge-duplicates = upsert on the primary key.
      return=representation makes PostgREST echo the stored row, so callers can
      sync their state from what the database really persisted instead of from
      the optimistic payload. Several rows are stored all or none. Returns null if the body can't be parsed. */
  async upsert(table: string, obj: Record<string, unknown> | Record<string, unknown>[], token: string): Promise<unknown> {
    const r = await authedFetch(`${SUPA_URL}/rest/v1/${table}`, {
      method: 'POST',
      body: JSON.stringify(obj),
    }, token, { Prefer: 'resolution=merge-duplicates,return=representation' });
    if (!r.ok) {
      const e = await r.json().catch(() => ({} as Record<string, string>));
      console.error(`[Supabase] upsert("${table}") HTTP ${r.status}:`, e);
      if (e.code === '42501') throw new Error('Keine Berechtigung (RLS). Bitte neu anmelden oder Admin kontaktieren.');
      throw new Error(e.message || e.hint || `HTTP ${r.status}${e.code ? ' (' + e.code + ')' : ''}`);
    }
    return r.json().catch(() => null);
  },
  /** Inserts the row unless its id exists already (then nothing is changed).
      Resolves with whether it was inserted. */
  async insertNew(table: string, obj: Record<string, unknown>, token: string): Promise<boolean> {
    const r = await authedFetch(`${SUPA_URL}/rest/v1/${table}`, {
      method: 'POST',
      body: JSON.stringify(obj),
    }, token, { Prefer: 'resolution=ignore-duplicates,return=representation' });
    const body = await r.json().catch(() => null);
    if (!r.ok) {
      const e = (body ?? {}) as Record<string, string>;
      console.error(`[Supabase] insertNew("${table}") HTTP ${r.status}:`, e);
      throw new Error(e.message || e.hint || `HTTP ${r.status}`);
    }
    return Array.isArray(body) && body.length > 0;
  },
  async delete(table: string, id: string, token: string) {
    const r = await authedFetch(`${SUPA_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }, token);
    if (!r.ok) {
      const e = await r.json().catch(() => ({} as Record<string, string>));
      throw new Error(e.message || e.hint || `HTTP ${r.status}`);
    }
  },
  /** Next free number (MAX + 1) of a sequence, read from the database. */
  async nextNumber(table: DocTable, art: string, token: string): Promise<number> {
    const n = await rpc('next_document_number', { p_table: table, p_art: art }, token);
    if (typeof n !== 'number') throw new Error('Ungültige Nummer vom Server');
    return n;
  },
  /** Inserts a document. With `auto` the database assigns the next number under a
      lock, so simultaneous saves can't collide; returns the document as stored. */
  async createDocument<T>(table: DocTable, id: string, data: T, auto: boolean, token: string): Promise<T> {
    return await rpc('create_document', { p_table: table, p_id: id, p_data: data, p_auto: auto }, token) as T;
  },
};

export type DocTable = 'orders' | 'offerten' | 'rechnungen';

async function rpc(fn: string, args: Record<string, unknown>, token: string): Promise<unknown> {
  const r = await authedFetch(`${SUPA_URL}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) }, token);
  if (!r.ok) {
    const e = await r.json().catch(() => ({} as Record<string, string>));
    console.error(`[Supabase] rpc("${fn}") HTTP ${r.status}:`, e);
    if (e.code === '42501') throw new Error('Keine Berechtigung (RLS). Bitte neu anmelden oder Admin kontaktieren.');
    throw new Error(e.message || e.hint || `HTTP ${r.status}`);
  }
  return r.json();
}
