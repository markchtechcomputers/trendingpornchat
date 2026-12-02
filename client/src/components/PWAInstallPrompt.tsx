import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export default function PWAInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [showIOSHelp, setShowIOSHelp] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) return;

    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIOS) setVisible(true);

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
      setVisible(true);
    };
    const onInstalled = () => {
      setVisible(false);
      setInstallEvent(null);
      setShowIOSHelp(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!visible) return null;

  const install = async () => {
    if (!installEvent) {
      setShowIOSHelp(true);
      return;
    }
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted") setVisible(false);
    setInstallEvent(null);
  };

  return (
    <aside style={{ position: "fixed", zIndex: 80, right: 16, bottom: 16, width: "min(360px, calc(100vw - 32px))", padding: 16, borderRadius: 16, background: "#142725", color: "#f4fbf8", boxShadow: "0 16px 48px #07131155", border: "1px solid #ffffff1c" }} aria-label="Install Trending Now">
      <button onClick={() => setVisible(false)} aria-label="Dismiss install prompt" style={{ position: "absolute", right: 9, top: 9, color: "#b5c8c1", background: "transparent", padding: 5 }}><X size={16} /></button>
      <div style={{ display: "flex", alignItems: "center", gap: 11, paddingRight: 18 }}>
        <img src="/channel-avatar.png" alt="" style={{ width: 42, height: 42, borderRadius: 12, objectFit: "cover" }} />
        <div><strong style={{ display: "block", fontSize: 14 }}>Install Trending Now</strong><span style={{ color: "#b5c8c1", fontSize: 11 }}>Add the channel to your home screen.</span></div>
      </div>
      {showIOSHelp && <p style={{ color: "#d4e2dd", fontSize: 12, lineHeight: 1.6, margin: "12px 0 0" }}>In Safari, tap the Share icon, then choose “Add to Home Screen”.</p>}
      <button onClick={install} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%", marginTop: 13, minHeight: 40, borderRadius: 10, background: "#42d3b1", color: "#102a27", fontSize: 12, fontWeight: 700 }}>
        <Download size={15} /> {installEvent ? "Install app" : "How to install"}
      </button>
    </aside>
  );
}
