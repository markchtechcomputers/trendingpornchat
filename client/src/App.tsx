import { useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Community from "./pages/Community";
import PWAInstallPrompt from "./components/PWAInstallPrompt";

// Keep a same-page history entry available so browser Back from the app's
// landing page does not immediately leave/close an installed PWA or tab.
function BrowserBackGuard() {
  useEffect(() => {
    const marker = "__trendingNowBackGuard";
    const addGuardEntry = () => {
      window.history.pushState({ [marker]: true }, "", window.location.href);
    };

    // Add one entry behind the app's first route.
    addGuardEntry();

    const handlePopState = () => {
      // Let Wouter handle normal in-app navigation (for example Community -> Broadcast).
      // Only restore the guard when Back has reached the Broadcast landing route.
      if (window.location.pathname === "/") {
        addGuardEntry();
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  return null;
}

function Router() {
  return (
    <Switch>
      <Route path={"/"} component={Home} />
      <Route path={"/community"} component={Community} />
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <Toaster />
          <BrowserBackGuard />
          <PWAInstallPrompt />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
