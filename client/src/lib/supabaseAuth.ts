// These are public Supabase client settings. Keep the defaults so OAuth still works\n// when a host does not inject Vite variables into its Docker build.\nconst SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "https://voktoxsxbyzhfmthmuzn.supabase.co";\nconst SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) || "sb_publishable_Y38R3cWY9x5vunVJ1us4jQ_QO4uXMoW";
const STORAGE_KEY = "tp-chat-supabase-session";

export type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email?: string; user_metadata?: Record<string, unknown> };
};

function configured() {
  return { url: SUPABASE_URL.replace(/\/$/, ""), key: SUPABASE_KEY };
}
function save(session: AuthSession | null) {
  if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event("tp-chat-auth-change"));
}
function read(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as AuthSession;
    return value?.access_token && value?.refresh_token ? value : null;
  } catch { return null; }
}
async function request(path: string, body: unknown) {
  const { url, key } = configured();
  const response = await fetch(`${url}/auth/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || data.error || "Authentication failed.");
  return data;
}
function normalize(data: any): AuthSession {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
    user: data.user,
  };
}

export function consumeOAuthCallback() {
  if (typeof window === "undefined" || !window.location.hash.includes("access_token=")) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const access = params.get("access_token");
  const refresh = params.get("refresh_token");
  if (access && refresh) {
    const user: AuthSession["user"] = { id: params.get("user_id") || "", email: params.get("email") || undefined };
    save({ access_token: access, refresh_token: refresh, expires_at: Number(params.get("expires_at")) || Math.floor(Date.now()/1000)+Number(params.get("expires_in")||3600), user });
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
  }
}
consumeOAuthCallback();

export async function getAccessToken(): Promise<string | null> {
  const session = read();
  if (!session) return null;
  if (session.expires_at > Math.floor(Date.now() / 1000) + 60) return session.access_token;
  try {
    const data = await request("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    const next = normalize(data);
    save(next);
    return next.access_token;
  } catch {
    save(null);
    return null;
  }
}
export async function signInWithPassword(email: string, password: string) {
  const data = await request("token?grant_type=password", { email, password });
  save(normalize(data));
}
export async function signUp(email: string, password: string) {
  const data = await request("signup", { email, password, options: { emailRedirectTo: window.location.origin } });
  if (data.access_token && data.refresh_token) save(normalize(data));
  return Boolean(data.access_token);
}
export async function signInWithGoogle() {
  const { url, key } = configured();
  const redirect = encodeURIComponent(window.location.origin);
  window.location.href = `${url}/auth/v1/authorize?provider=google&redirect_to=${redirect}&apikey=${encodeURIComponent(key)}`;
}
export function signOut() { save(null); }
export function currentSession() { return read(); }
