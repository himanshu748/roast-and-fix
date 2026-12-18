import React from "react";
import ReactDOM from "react-dom/client";
import * as Sentry from "@sentry/react";
import { ConvexReactClient } from "convex/react";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import App from "./App";
import "./styles.css";

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  enabled: Boolean(import.meta.env.VITE_SENTRY_DSN),
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 1.0,
  tracePropagationTargets: [/convex\.cloud/],
});

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);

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
        <ConvexProviderWithAuthKit client={convex} useAuth={useAuth}>
          <App />
        </ConvexProviderWithAuthKit>
      </AuthKitProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>,
);
