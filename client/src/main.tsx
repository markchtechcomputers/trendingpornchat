import { trpc } from "@/lib/trpc";
import { getAccessToken } from "@/lib/supabaseAuth";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";

const queryClient = new QueryClient();
const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      async headers() {
        const token = await getAccessToken();
        return token ? { Authorization: `Bearer ${token}` } : {};
      },
      fetch(input, init) {
        return globalThis.fetch(input, { ...(init ?? {}), credentials: "include" });
      },
    }),
  ],
});

if ("serviceWorker" in navigator) {
  let refreshing = false;

  // Reload once the new worker has activated and taken control.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        const checkForUpdates = () => {
          if (document.visibilityState === "visible" && navigator.onLine) {
            void registration.update().catch((error) => {
              console.warn("PWA update check failed:", error);
            });
          }
        };

        // Apply an update that was already waiting when this page opened.
        if (registration.waiting) {
          registration.waiting.postMessage({ type: "SKIP_WAITING" });
        }

        // Activate newly downloaded workers immediately; controllerchange reloads safely.
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              installing.postMessage({ type: "SKIP_WAITING" });
            }
          });
        });

        checkForUpdates();
        window.addEventListener("focus", checkForUpdates);
        window.addEventListener("online", checkForUpdates);
        document.addEventListener("visibilitychange", checkForUpdates);

        // Also check periodically while the installed app remains open.
        window.setInterval(checkForUpdates, 60 * 60 * 1000);
      })
      .catch((error) => {
        console.warn("PWA service worker registration failed:", error);
      });
  });
}

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);
