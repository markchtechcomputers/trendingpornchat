// These are public Supabase client settings. Keep the defaults so OAuth still works
// when a host does not inject Vite variables into its Docker build.
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "https://voktoxsxbyzhfmthmuzn.supabase.co";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) || "sb_publishable_Y38R3cWY9x5vunVJ1us4jQ_QO4uXMoW";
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
class AuthRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "AuthRequestError";
  }
}

async function request(path: string, body: unknown) {
  const { url, key } = configured();
  const response = await fetch(`${url}/auth/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AuthRequestError(
      data.msg || data.message || data.error_description || data.error || "Authentication failed.",
      response.status,
      data.error_code || data.code || data.error
    );
  }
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
  if (typeof window === "undefined" || !window.location.hash) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const access = params.get("access_token");
  const refresh = params.get("refresh_token");
  const authError = params.get("error_description") || params.get("error");
  if (authError) {
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    window.dispatchEvent(new CustomEvent("tp-chat-auth-error", { detail: authError }));
    return;
  }
  if (!access || !refresh) return;

  // Supabase's implicit OAuth callback returns a signed access token in the URL
  // fragment. Read its subject only to associate the local cache; the server
  // still verifies the token cryptographically on every authenticated request.
  let userId = "";
  let email: string | undefined;
  try {
    const payload = access.split(".")[1];
    const decoded = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: string; email?: string };
    userId = decoded.sub || "";
    email = decoded.email;
  } catch {
    window.dispatchEvent(new CustomEvent("tp-chat-auth-error", { detail: "Google returned an invalid sign-in response. Please try again." }));
    return;
  }

  save({
    access_token: access,
    refresh_token: refresh,
    expires_at: Number(params.get("expires_at")) || Math.floor(Date.now() / 1000) + Number(params.get("expires_in") || 3600),
    user: { id: userId, email },
  });
  if (params.get("type") === "recovery") sessionStorage.setItem("tp-chat-password-recovery", "true");
  // Remove tokens from the address bar immediately after saving the session.
  window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
}
consumeOAuthCallback();

let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const refresh = async (): Promise<string | null> => {
    // Another tab may have refreshed the shared session while this tab waited.
    const latest = read();
    if (!latest) return null;
    if (latest.expires_at > Math.floor(Date.now() / 1000) + 60) return latest.access_token;

    try {
      const data = await request("token?grant_type=refresh_token", { refresh_token: latest.refresh_token });
      const next = normalize(data);
      save(next);
      return next.access_token;
    } catch (error) {
      // A temporary network/server failure must never erase a valid saved login.
      // Only clear the session when Supabase explicitly rejects the refresh token.
      const authError = error instanceof AuthRequestError ? error : null;
      const code = authError?.code?.toLowerCase() ?? "";
      const message = error instanceof Error ? error.message.toLowerCase() : "";

      // Another browser window may have rotated the refresh token while this
      // request was in flight. Always use the newer saved session if it exists.
      const latestAfterFailure = read();
      if (latestAfterFailure && latestAfterFailure.refresh_token !== latest.refresh_token) {
        if (latestAfterFailure.expires_at > Math.floor(Date.now() / 1000)) {
          return latestAfterFailure.access_token;
        }
        return null; // A later request will refresh the newer saved token.
      }

      // A reused token can be reported during a cross-window refresh race.
      // Never erase a Windows/PWA user's saved login for that ambiguous case.
      const definitelyInvalid = authError?.status === 400 && (
        ["invalid_grant", "refresh_token_not_found", "invalid_refresh_token"].includes(code) ||
        message.includes("refresh token not found") ||
        message.includes("invalid refresh token")
      );
      if (definitelyInvalid) {
        // Re-check immediately before clearing; a second window may have
        // completed a successful rotation since the previous read.
        const finalSession = read();
        if (finalSession && finalSession.refresh_token !== latest.refresh_token) {
          return finalSession.expires_at > Math.floor(Date.now() / 1000)
            ? finalSession.access_token
            : null; // Preserve it; the next request can retry refresh.
        }
        save(null);
        return null;
      }

      console.warn("[Auth] Session refresh failed; preserving the saved login for retry:", error);
      const stillCurrent = read();
      return stillCurrent && stillCurrent.expires_at > Math.floor(Date.now() / 1000)
        ? stillCurrent.access_token
        : null;
    }
  };

  // Web Locks serialize refresh-token rotation across tabs and installed PWA windows.
  const run = async () => {
    if (typeof navigator !== "undefined" && "locks" in navigator) {
      return (navigator as Navigator & { locks: { request<T>(name: string, callback: () => Promise<T>): Promise<T> } })
        .locks.request("tp-chat-supabase-session-refresh", refresh);
    }
    return refresh();
  };

  if (!refreshInFlight) {
    refreshInFlight = run().finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function getAccessToken(): Promise<string | null> {
  const session = read();
  if (!session) return null;
  if (session.expires_at > Math.floor(Date.now() / 1000) + 60) return session.access_token;
  return refreshAccessToken();
}
export async function signInWithPassword(email: string, password: string, captchaToken: string) {
  if (!captchaToken) throw new Error("Complete the security check before signing in.");
  const data = await request("token?grant_type=password", { email, password, gotrue_meta_security: { captcha_token: captchaToken } });
  save(normalize(data));
}
export async function signUp(email: string, password: string, captchaToken: string) {
  if (!captchaToken) throw new Error("Complete the security check before creating your account.");
  const data = await request("signup", { email, password, gotrue_meta_security: { captcha_token: captchaToken }, options: { emailRedirectTo: window.location.origin } });
  // Remember successful registrations until the user has a session. This also
  // covers email-confirmation signups where Supabase returns no access token yet.
  localStorage.setItem("tp-chat-pwa-registration-pending", "true");
  if (data.access_token && data.refresh_token) save(normalize(data));
  else window.dispatchEvent(new Event("tp-chat-auth-change"));
  return Boolean(data.access_token);
}
export async function requestPasswordReset(email: string, captchaToken: string) {
  if (!captchaToken) throw new Error("Complete the security check before requesting a password reset.");
  const { url, key } = configured();
  const response = await fetch(`${url}/auth/v1/recover`, { method:"POST", headers:{"Content-Type":"application/json",apikey:key}, body:JSON.stringify({email,redirect_to:`${window.location.origin}/?auth=reset`,gotrue_meta_security:{captcha_token:captchaToken}}) });
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw new AuthRequestError(data.msg||data.message||data.error_description||data.error||"Password reset request failed.",response.status,data.error_code||data.code||data.error);
}
export async function updatePassword(password: string) {
  const token = await getAccessToken();
  if(!token) throw new Error("Your password reset link has expired. Request a new one.");
  const {url,key}=configured();
  const response=await fetch(`${url}/auth/v1/user`,{method:"PUT",headers:{"Content-Type":"application/json",apikey:key,Authorization:`Bearer ${token}`},body:JSON.stringify({password})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw new AuthRequestError(data.msg||data.message||data.error_description||data.error||"Could not update your password.",response.status,data.error_code||data.code||data.error);
  sessionStorage.removeItem("tp-chat-password-recovery");
}
export function isPasswordRecovery(){return typeof window!=="undefined"&&sessionStorage.getItem("tp-chat-password-recovery")==="true";}


// Google Identity Services returns a Google-issued ID token directly.
// Supabase verifies that token and creates the app session; users never land
// on a Supabase-hosted sign-in page.
export async function signInWithGoogleCredential(idToken: string, nonce: string): Promise<void> {
  if (!idToken) throw new Error("Google did not return an ID token. Please try again.");
  const data = await request("token?grant_type=id_token", {
    provider: "google",
    id_token: idToken,
    nonce,
  });
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error("Google sign-in did not return a valid session.");
  }
  // Supabase creates the user record on a first Google registration. A freshly
  // created account is treated as a registration; returning users are not.
  const createdAt = Date.parse(data.user.created_at || "");
  if (Number.isFinite(createdAt) && Date.now() - createdAt < 2 * 60 * 1000) {
    localStorage.setItem("tp-chat-pwa-registration-pending", "true");
  }
  save(normalize(data));
}
export function signOut() { save(null); }
export function currentSession() { return read(); }


// Cloudflare Turnstile is loaded once and only when signup is opened.
let turnstileScriptReady: Promise<void> | null = null;
let turnstileConfigReady: Promise<string> | null = null;

async function loadTurnstile() {
  // Fetch the public site key while the Cloudflare library downloads so the
  // widget is not waiting on two network requests in sequence.
  if (!turnstileConfigReady) {
    turnstileConfigReady = fetch("/api/auth/captcha/config", { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Security check configuration could not be loaded.");
        const config = await response.json() as { siteKey?: string };
        if (!config.siteKey) throw new Error("Turnstile is not configured. Set TURNSTILE_SITE_KEY on the chat service.");
        return config.siteKey;
      }).catch(error => {
        turnstileConfigReady = null;
        throw error;
      });
  }

  const w = window as any;
  const loadScript = async () => {
    if (w.turnstile) return;
    if (!turnstileScriptReady) {
      turnstileScriptReady = new Promise<void>((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile="true"]');
        const script = existing ?? document.createElement("script");
        let settled = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          if (error) reject(error);
          else resolve();
        };
        const timeout = window.setTimeout(() => {
          finish(new Error("Cloudflare security check is taking too long to load. Check your connection and try again."));
        }, 15000);
        const checkReady = () => {
          if (w.turnstile) finish();
        };
        script.addEventListener("load", checkReady, { once: true });
        script.addEventListener("error", () => finish(new Error("The security check could not load. Check your connection and try again.")), { once: true });
        if (!existing) {
          script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
          script.async = true;
          script.defer = true;
          script.dataset.turnstile = "true";
          document.head.appendChild(script);
        }
        // An existing script may already have fired its load event before
        // this screen mounted. Check the global immediately and briefly poll
        // for that case instead of waiting forever for an event that has passed.
        checkReady();
        const poll = window.setInterval(() => {
          if (w.turnstile) {
            window.clearInterval(poll);
            finish();
          } else if (settled) {
            window.clearInterval(poll);
          }
        }, 100);
      }).catch(error => {
        turnstileScriptReady = null;
        throw error;
      });
    }
    await turnstileScriptReady;
  };

  const [siteKey] = await Promise.all([turnstileConfigReady, loadScript()]);
  if (!w.turnstile) throw new Error("Cloudflare security check loaded without initializing. Please refresh and try again.");
  return { api: w.turnstile, siteKey };
}
export async function mountTurnstileWidget(container: HTMLElement, onToken: (token: string) => void) {
  const { api, siteKey } = await loadTurnstile();
  container.innerHTML = "";
  const widgetId = api.render(container, {
    sitekey: siteKey,
    callback: (token: string) => onToken(token),
    "expired-callback": () => onToken(""),
    "error-callback": () => onToken(""),
    theme: "light",
    size: "normal",
  });
  return {
    // Read the token directly from Turnstile at submit time. This avoids a
    // React state/ref timing gap between the widget callback and form submit.
    getResponse() { try { return api.getResponse(widgetId) || ""; } catch { return ""; } },
    reset() { try { api.reset(widgetId); } catch {} onToken(""); },
    remove() { try { api.remove(widgetId); } catch {} container.innerHTML = ""; onToken(""); },
  };
}
