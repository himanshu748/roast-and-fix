/**
 * Some browsers, extensions and automation tools replace window.WebSocket with something that throws
 * when constructed. Convex opens its socket during render, so that throw took down the whole page.
 * Here a failed open becomes an ordinary closed socket: Convex retries with backoff, and
 * useLiveQuery keeps the page working over HTTP meanwhile.
 */
export function SafeWebSocket(url: string | URL, protocols?: string | string[]): WebSocket {
  try {
    return new window.WebSocket(url, protocols);
  } catch (e) {
    console.warn("Live connection unavailable, using HTTP instead.", e);
    const dead = {
      readyState: 3,
      onopen: null, onmessage: null, onerror: null,
      onclose: null as null | ((e: { code: number; reason: string }) => void),
      send() {},
      close() {},
    };
    setTimeout(() => dead.onclose?.({ code: 1006, reason: "WebSocketUnavailable" }), 0);
    return dead as unknown as WebSocket;
  }
}
