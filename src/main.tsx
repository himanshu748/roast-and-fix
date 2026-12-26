import React, { useCallback, useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import * as Sentry from "@sentry/react";
import { ConvexReactClient } from "convex/react";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import App from "./App";
import { SafeWebSocket } from "./safeSocket";
import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/tiro-devanagari-hindi/400.css";
import "./styles.css";

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  enabled: Boolean(import.meta.env.VITE_SENTRY_DSN),
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 1.0,
  tracePropagationTargets: [/convex\.cloud/],
});

// AuthKit can hang on a stale stored session (a refresh that never answers). Convex holds every
// query, the public feed included, until auth settles, so cap the wait and fall back to signed out.
function useAuthWithTimeout() {
  const auth = useAuth();
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (!auth.isLoading) return setGaveUp(false);
    const t = setTimeout(() => setGaveUp(true), 6000);
    return () => clearTimeout(t);
  }, [auth.isLoading]);
  const { getAccessToken } = auth;
  const timedToken = useCallback(
    () =>
      Promise.race([
        getAccessToken(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("token timeout")), 8000)),
      ]),
    [getAccessToken],
  );
  return { ...auth, isLoading: auth.isLoading && !gaveUp, user: gaveUp ? null : auth.user, getAccessToken: timedToken };
}

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string, {
  webSocketConstructor: SafeWebSocket as unknown as typeof WebSocket,
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary fallback={<p className="crash">Something broke. Sentry already knows.</p>}>
      <AuthKitProvider
        clientId={import.meta.env.VITE_WORKOS_CLIENT_ID as string}
        redirectUri={import.meta.env.VITE_WORKOS_REDIRECT_URI ?? window.location.origin}
        // Without a custom WorkOS auth domain the refresh cookie lives on authkit.app (third party),
        // so browsers drop it and every reload signs you out. devMode keeps it in localStorage.
        devMode={import.meta.env.VITE_WORKOS_DEV_MODE !== "false"}
      >
        <ConvexProviderWithAuthKit client={convex} useAuth={useAuthWithTimeout as typeof useAuth}>
          <App />
        </ConvexProviderWithAuthKit>
      </AuthKitProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>,
);
