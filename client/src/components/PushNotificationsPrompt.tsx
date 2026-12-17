import { useCallback, useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

function isInstalledPwa() {
  return window.matchMedia("(display-mode: standalone)").matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function decodeVapidKey(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

export default function PushNotificationsPrompt() {
  const { user } = useAuth();
  const [installed, setInstalled] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const publicKeyQuery = trpc.push.publicKey.useQuery(undefined, { enabled: Boolean(user), staleTime: 60 * 60 * 1000 });
  const saveSubscription = trpc.push.subscribe.useMutation();

  useEffect(() => {
    setInstalled(isInstalledPwa());
    if (!user) return;
    setDismissed(localStorage.getItem("tp-chat-push-dismissed-" + user.id) === "1");
  }, [user?.id]);

  const syncSubscription = useCallback(async () => {
    const publicKey = publicKeyQuery.data?.publicKey;
    if (!publicKey || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return false;
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeVapidKey(publicKey),
      });
    }
    const data = subscription.toJSON();
    if (!data.endpoint || !data.keys?.p256dh || !data.keys?.auth) throw new Error("Your browser did not return a complete push subscription.");
    await saveSubscription.mutateAsync({
      subscription: {
        endpoint: data.endpoint,
        expirationTime: data.expirationTime ?? null,
        keys: { p256dh: data.keys.p256dh, auth: data.keys.auth },
      },
    });
    setEnabled(true);
    return true;
  }, [publicKeyQuery.data?.publicKey, saveSubscription.mutateAsync]);

  useEffect(() => {
    if (!installed || !user || !publicKeyQuery.data?.publicKey || !("Notification" in window) || Notification.permission !== "granted") return;
    void syncSubscription().catch(error => console.warn("[Push] Could not restore notification subscription:", error));
  }, [installed, user?.id, publicKeyQuery.data?.publicKey, syncSubscription]);

  const enable = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
        toast.error("This browser does not support PWA push notifications.");
        return;
      }
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") {
        toast.info("Notifications are still off. You can enable them in your browser settings.");
        return;
      }
      const saved = await syncSubscription();
      if (saved) toast.success("Notifications enabled. You’ll be alerted when new posts, texts and clips are shared.");
    } catch (error) {
      console.error("[Push] Subscription failed:", error);
      toast.error(error instanceof Error ? error.message : "Could not enable notifications.");
    } finally {
      setBusy(false);
    }
  };

  const dismiss = () => {
    setDismissed(true);
    if (user) localStorage.setItem("tp-chat-push-dismissed-" + user.id, "1");
  };

  if (!installed || !user || enabled || dismissed || !publicKeyQuery.data?.publicKey || !("Notification" in window) || Notification.permission === "denied") return null;

  return (
    <aside role="dialog" aria-label="Enable Trending Now notifications" style={{ position: "fixed", zIndex: 110, left: 16, right: 16, bottom: "max(16px, env(safe-area-inset-bottom))", margin: "0 auto", width: "min(420px, calc(100vw - 32px))", padding: 16, borderRadius: 16, background: "#142725", color: "#f4fbf8", boxShadow: "0 16px 48px #07131166", border: "1px solid #ffffff24" }}>
      <button onClick={dismiss} aria-label="Dismiss notification prompt" style={{ position: "absolute", right: 9, top: 9, color: "#b5c8c1", background: "transparent", padding: 5 }}><X size={16} /></button>
      <div style={{ display: "flex", alignItems: "center", gap: 11, paddingRight: 20 }}>
        <span style={{ width: 42, height: 42, display: "grid", placeItems: "center", borderRadius: 12, background: "#244b43", color: "#63e3c1" }}><Bell size={21} /></span>
        <div><strong style={{ display: "block", fontSize: 14 }}>Stay updated</strong><span style={{ color: "#b5c8c1", fontSize: 12 }}>Get alerts for new posts, messages and mutual matches, even when the app is closed.</span></div>
      </div>
      <button onClick={enable} disabled={busy} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%", marginTop: 13, minHeight: 42, borderRadius: 10, background: "#42d3b1", color: "#102a27", fontSize: 12, fontWeight: 700, opacity: busy ? 0.7 : 1 }}>
        <Bell size={15} /> {busy ? "Enabling…" : "Enable notifications"}
      </button>
    </aside>
  );
}
