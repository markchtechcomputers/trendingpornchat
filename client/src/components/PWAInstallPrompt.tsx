import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

const SESSION_KEY = "tp-chat-supabase-session";

function hasSignedInSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const session = JSON.parse(raw);
    return Boolean(session?.access_token && session?.refresh_token);
  } catch {
    return false;
  }
}

export default function PWAInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [showIOSHelp, setShowIOSHelp] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [visible, setVisible] = useState(false);
  const [installed, setInstalled] = useState(false);
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    if (standalone) return;

    const syncAuth = () => {
      const next = hasSignedInSession();
      setSignedIn(next);
      if (next) {
        setVisible(true);
        // Show the manual route immediately on browsers that do not expose
        // the native install event (notably iOS Safari).
        if (!installEvent) setShowIOSHelp(true);
      }
    };
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
      setShowIOSHelp(false);
      if (hasSignedInSession()) setVisible(true);
    };
    const onInstalled = () => {
      setInstalled(true);
      setVisible(false);
      setInstallEvent(null);
      setShowIOSHelp(false);
    };

    syncAuth();
    window.addEventListener("tp-chat-auth-change", syncAuth);
    window.addEventListener("storage", syncAuth);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("tp-chat-auth-change", syncAuth);
      window.removeEventListener("storage", syncAuth);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!visible || !signedIn || installed) return null;

  const install = async () => {
    if (!installEvent) {
      setShowIOSHelp(true);
      return;
    }
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      if (choice.outcome === "accepted") setVisible(false);
    } catch (error) {
      console.warn("PWA installation prompt could not be opened:", error);
    } finally {
      setInstallEvent(null);
    }
  };

  return (
    <aside role="dialog" aria-modal="false" aria-live="polite" style={{ position: "fixed", zIndex: 100, right: 16, bottom: "max(16px, env(safe-area-inset-bottom))", width: "min(360px, calc(100vw - 32px))", padding: 16, borderRadius: 16, background: "#142725", color: "#f4fbf8", boxShadow: "0 16px 48px #07131155", border: "1px solid #ffffff1c" }} aria-label="Install Trending Now">
      <button onClick={() => setVisible(false)} aria-label="Dismiss install prompt" style={{ position: "absolute", right: 9, top: 9, color: "#b5c8c1", background: "transparent", padding: 5 }}><X size={16} /></button>
      <div style={{ display: "flex", alignItems: "center", gap: 11, paddingRight: 18 }}>
        <img src="/channel-avatar.png" alt="" style={{ width: 42, height: 42, borderRadius: 12, objectFit: "cover" }} />
        <div><strong style={{ display: "block", fontSize: 14 }}>Get the Trending Now app</strong><span style={{ color: "#b5c8c1", fontSize: 11 }}>Add it to your phone for quicker access.</span></div>
      </div>
      {showIOSHelp && <p style={{ color: "#d4e2dd", fontSize: 12, lineHeight: 1.6, margin: "12px 0 0" }}>{isIOS ? 'In Safari, tap Share, then “Add to Home Screen”, and confirm.' : 'Open your browser menu and choose “Install app” or “Add to Home screen”.'}</p>}
      <button onClick={install} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%", marginTop: 13, minHeight: 42, borderRadius: 10, background: "#42d3b1", color: "#102a27", fontSize: 12, fontWeight: 700 }}>
        <Download size={15} /> {installEvent ? "Install app" : "Show installation steps"}
      </button>
    </aside>
  );
}
