import * as Sentry from "@sentry/node";

let started = false;

/** Sentry for the Convex Node actions. Agent tracing needs tracing on. */
export function initSentry() {
  if (started) return Sentry;
  started = true;
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    enabled: Boolean(process.env.SENTRY_DSN),
    environment: process.env.SENTRY_ENVIRONMENT ?? "production",
    tracesSampleRate: 1.0,
  });
  return Sentry;
}

export { Sentry };
