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
  if (typeof window === "undefined" || !window.location.hash.includes("access_token=")) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const access = params.get("access_token");
  const refresh = params.get("refresh_token");
  if (access && refresh) {
    const user: AuthSession["user"] = { id: params.get("user_id") || "", email: params.get("email") || undefined };
    save({ access_token: access, refresh_token: refresh, expires_at: Number(params.get("expires_at")) || Math.floor(Date.now()/1000)+Number(params.get("expires_in")||3600), user });
    if (params.get("type") === "recovery") sessionStorage.setItem("tp-chat-password-recovery", "true");
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
  }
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
      const permanentlyInvalid = authError?.status === 400 && (
        ["invalid_grant", "refresh_token_not_found", "invalid_refresh_token", "refresh_token_already_used"].includes(code) ||
        message.includes("refresh token not found") ||
        message.includes("invalid refresh token")
      );
      if (permanentlyInvalid) {
        save(null);
        return null;
      }

      console.warn("[Auth] Session refresh temporarily failed; keeping the saved login:", error);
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
  if (data.access_token && data.refresh_token) save(normalize(data));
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


let googleIdentityReady: Promise<void> | null = null;
let googleSignInResolve: (() => void) | null = null;
let googleSignInReject: ((error: Error) => void) | null = null;

async function prepareGoogleIdentity() {
  if (googleIdentityReady) return googleIdentityReady;
  googleIdentityReady = (async () => {
    const configResponse = await fetch("/api/auth/google/config", { cache: "no-store" });
    if (!configResponse.ok) throw new Error("Google sign-in configuration could not be loaded.");
    const config = await configResponse.json() as { clientId?: string };
    if (!config.clientId) throw new Error("Google sign-in needs GOOGLE_CLIENT_ID configured on the chat service.");
    const w = window as any;
    if (!w.google?.accounts?.id) {
      await new Promise<void>((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity="true"]');
        const script = existing ?? document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.dataset.googleIdentity = "true";
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Google sign-in could not load. Check your connection and try again."));
        if (!existing) document.head.appendChild(script);
      });
    }
    if (!w.google?.accounts?.id) throw new Error("Google sign-in did not initialize.");
    w.google.accounts.id.initialize({
      client_id: config.clientId,
      callback: async (response: { credential?: string }) => {
        try {
          if (!response.credential) throw new Error("Google did not return an identity token.");
          // Google may include a nonce claim in its ID token. Supabase requires
          // the same nonce to be supplied alongside that token; omitting it
          // causes a nonce mismatch validation error.
          let nonce: string | undefined;
          try {
            const encodedPayload = response.credential.split(".")[1];
            if (encodedPayload) {
              const base64 = encodedPayload.replace(/-/g, "+").replace(/_/g, "/");
              const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
              if (typeof payload.nonce === "string" && payload.nonce) nonce = payload.nonce;
            }
          } catch {
            // Supabase will validate the original ID token if it has no nonce claim.
          }
          const data = await request("token?grant_type=id_token", {
            provider: "google",
            id_token: response.credential,
            ...(nonce ? { nonce } : {}),
          });
          // Save the session and let the auth-change listener refresh the
          // current user query. Avoid navigating the parent while Google is
          // finishing its popup callback; that can make the Google window flash
          // and close before its flow completes.
          save(normalize(data));
          googleSignInResolve?.();
        } catch (error) {
          const message = error instanceof Error ? error.message : "Google sign-in failed.";
          googleSignInReject?.(new Error(message));
          window.dispatchEvent(new CustomEvent("tp-chat-auth-error", { detail: message }));
        } finally {
          googleSignInResolve = null;
          googleSignInReject = null;
        }
      },
      ux_mode: "popup",
      // Always require an explicit account choice. Do not enable the FedCM
      // button's returning-user auto-select behavior.
      auto_select: false,
      use_fedcm_for_button: false,
      button_auto_select: false,
    });
  })().catch(error => {
    googleIdentityReady = null;
    throw error;
  });
  return googleIdentityReady;
}

// Mount Google's official button so the browser receives a genuine Google sign-in
// interaction. The One Tap prompt is not a reliable replacement for a clicked button.
export async function mountGoogleSignInButton(container: HTMLElement) {
  await prepareGoogleIdentity();
  const google = (window as any).google;
  container.innerHTML = "";

  // GIS renders its button inside an iframe and requires a pixel width.
  // Establish the mount's full width before measuring so flex/grid sizing
  // cannot collapse the iframe to its minimum content width.
  container.style.setProperty("display", "flex", "important");
  container.style.setProperty("width", "100%", "important");
  container.style.setProperty("min-width", "0", "important");
  container.style.setProperty("max-width", "100%", "important");
  container.style.setProperty("flex", "0 0 100%", "important");
  container.style.setProperty("align-self", "stretch", "important");
  const measuredWidth = Math.floor(
    container.getBoundingClientRect().width ||
    container.parentElement?.getBoundingClientRect().width ||
    360
  );
  const buttonWidth = Math.max(200, Math.min(400, measuredWidth));

  google.accounts.id.renderButton(container, {
    // GIS requires an explicit pixel width for its iframe button.
    type: "standard",
    theme: "outline",
    size: "large",
    text: "continue_with",
    shape: "rectangular",
    logo_alignment: "left",
    width: buttonWidth,
  });

  // GIS creates its own iframe. Keep its actual rendered width aligned with
  // the measured card width rather than allowing legacy CSS to shrink it.
  const googleFrame = container.querySelector("iframe");
  if (googleFrame) {
    googleFrame.style.setProperty("display", "block", "important");
    googleFrame.style.setProperty("width", `${buttonWidth}px`, "important");
    googleFrame.style.setProperty("max-width", "100%", "important");
    googleFrame.style.setProperty("height", "44px", "important");
    googleFrame.style.setProperty("border", "0", "important");
  }
}

// Warm up Google's library and fetch the public client ID as soon as this module loads.
// This avoids waiting for network requests after the user clicks, which can cause browsers
// to lose the user gesture and block Google's sign-in window.
void prepareGoogleIdentity().catch(error => {
  console.warn("[Google sign-in] Preload failed:", error);
});

export async function signInWithGoogle() {
  // The identity script/config should already be loaded before the click.
  await prepareGoogleIdentity();
  return new Promise<void>((resolve, reject) => {
    googleSignInResolve = resolve;
    googleSignInReject = reject;
    const google = (window as any).google;
    try {
      google.accounts.id.prompt((notification: any) => {
        if (notification?.isNotDisplayed?.()) {
          googleSignInResolve = null;
          googleSignInReject = null;
          reject(new Error("Google sign-in could not open. Allow pop-ups for chat.trendingporn.top and try again."));
        }
      });
    } catch (error) {
      googleSignInResolve = null;
      googleSignInReject = null;
      reject(error instanceof Error ? error : new Error("Google sign-in could not open."));
    }
  });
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
