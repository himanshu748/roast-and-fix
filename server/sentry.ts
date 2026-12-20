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

/**
 * Runs one Convex action in a trace of its own.
 *
 * Convex keeps the Node process warm between actions, and nothing in it is an HTTP server
 * that Sentry instruments, so every span without a parent fell back to the same scope and
 * the same trace id. Sentry then showed three separate roasts as one 7.5 minute "run" with
 * 13 model calls. A fresh isolation scope and a new trace per action keeps each roast apart.
 */
export function inOwnTrace<T>(fn: () => Promise<T>): Promise<T> {
  initSentry();
  return Sentry.withIsolationScope(() => Sentry.startNewTrace(fn));
}

export { Sentry };
