import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

const SESSION_KEY = "tp-chat-supabase-session";
const REGISTRATION_PENDING_KEY = "tp-chat-pwa-registration-pending";
const DISMISSED_PREFIX = "tp-chat-pwa-install-dismissed:";

function getSessionUserId(): string | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    return session?.access_token && session?.refresh_token && session?.user?.id
      ? String(session.user.id)
      : null;
  } catch {
    return null;
  }
}

export default function PWAInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [showIOSHelp, setShowIOSHelp] = useState(false);
  const [visible, setVisible] = useState(false);
  const [installed, setInstalled] = useState(false);
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    if (standalone) return;

    const maybeShowInstallPrompt = () => {
      const userId = getSessionUserId();
      if (!userId) return;

      const dismissedKey = DISMISSED_PREFIX + userId;
      const justRegistered = localStorage.getItem(REGISTRATION_PENDING_KEY) === "true";

      // Show to an authenticated member who has not installed or dismissed
      // the PWA yet. A fresh registration gets one fresh invitation even if
      // an older dismissal marker exists from a previous account state.
      if (justRegistered) {
        localStorage.removeItem(dismissedKey);
        localStorage.removeItem(REGISTRATION_PENDING_KEY);
      } else if (localStorage.getItem(dismissedKey) === "true") {
        return;
      }

      setVisible(true);
      setShowIOSHelp(!installEvent);
    };

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
      setShowIOSHelp(false);
      // Do not display on ordinary visits or sign-ins. Registration is the trigger.
      maybeShowInstallPrompt();
    };

    const onInstalled = () => {
      setInstalled(true);
      setVisible(false);
      setInstallEvent(null);
      setShowIOSHelp(false);
    };

    maybeShowInstallPrompt();
    window.addEventListener("tp-chat-auth-change", maybeShowInstallPrompt);
    window.addEventListener("storage", maybeShowInstallPrompt);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("tp-chat-auth-change", maybeShowInstallPrompt);
      window.removeEventListener("storage", maybeShowInstallPrompt);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!visible || installed) return null;

  const dismiss = () => {
    const userId = getSessionUserId();
    if (userId) localStorage.setItem(DISMISSED_PREFIX + userId, "true");
    setVisible(false);
  };

  const install = async () => {
    if (!installEvent) {
      setShowIOSHelp(true);
      return;
    }
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      if (choice.outcome === "accepted") {
        setVisible(false);
      } else {
        // Keep the install card available so the user can retry.
        setShowIOSHelp(true);
      }
    } catch (error) {
      console.warn("PWA installation prompt could not be opened:", error);
      setShowIOSHelp(true);
    } finally {
      setInstallEvent(null);
    }
  };

  return (
    <aside role="dialog" aria-modal="false" aria-live="polite" style={{ position: "fixed", zIndex: 1000, right: 16, bottom: "max(16px, env(safe-area-inset-bottom))", width: "min(360px, calc(100vw - 32px))", padding: 16, borderRadius: 16, background: "#142725", color: "#f4fbf8", boxShadow: "0 16px 48px #07131166", border: "1px solid #ffffff1c" }} aria-label="Install Trending Now">
      <button onClick={dismiss} aria-label="Dismiss install prompt" style={{ position: "absolute", right: 9, top: 9, color: "#b5c8c1", background: "transparent", padding: 5 }}><X size={16} /></button>
      <div style={{ display: "flex", alignItems: "center", gap: 11, paddingRight: 18 }}>
        <img src="/channel-avatar.png" alt="" style={{ width: 46, height: 46, borderRadius: 13, objectFit: "cover" }} />
        <div><strong style={{ display: "block", fontSize: 15 }}>Welcome to Trending Now!</strong><span style={{ color: "#b5c8c1", fontSize: 12 }}>Install the app for quick access from your home screen.</span></div>
      </div>
      {showIOSHelp && <p style={{ color: "#d4e2dd", fontSize: 12, lineHeight: 1.6, margin: "12px 0 0" }}>{isIOS ? 'In Safari, tap Share, then “Add to Home Screen”, and confirm.' : 'Open your browser menu and choose “Install app” or “Add to Home screen”.'}</p>}
      <button onClick={install} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%", marginTop: 13, minHeight: 44, borderRadius: 10, background: "#42d3b1", color: "#102a27", fontSize: 13, fontWeight: 700 }}>
        <Download size={16} /> {installEvent ? "Install Trending Now" : "Show installation steps"}
      </button>
    </aside>
  );
}
