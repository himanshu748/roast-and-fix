/**
 * A stand-in for Gemini's streaming endpoint with the faults seen in production, for tests and
 * scripts/bench.ts. Times are milliseconds from the moment the model is asked.
 */
export type Script = {
  status?: number;
  headersAt: number;
  /** [when, text]. An empty text is a chunk that carries only metadata. */
  chunks: [number, string][];
  /** Ends without a finish reason, as a dropped connection does. */
  cutOff?: boolean;
};

const wait = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((yes, no) => {
    if (signal?.aborted) return no(signal.reason);
    const t = setTimeout(yes, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), no(signal.reason)), { once: true });
  });

export async function play(s: Script, signal?: AbortSignal | null): Promise<Response> {
  const t0 = Date.now();
  const until = (at: number) => wait(Math.max(0, at - (Date.now() - t0)), signal);
  await until(s.headersAt);
  if (s.status && s.status !== 200) return new Response("no", { status: s.status });
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(out) {
      try {
        for (const [i, [at, text]] of s.chunks.entries()) {
          await until(at);
          const last = i === s.chunks.length - 1;
          out.enqueue(
            enc.encode(
              `data: ${JSON.stringify({
                candidates: [{ content: { parts: text ? [{ text }] : [] }, ...(last && !s.cutOff ? { finishReason: "STOP" } : {}) }],
                usageMetadata: { promptTokenCount: 100, candidatesTokenCount: i + 1 },
              })}\n\n`,
            ),
          );
        }
        out.close();
      } catch (e) {
        out.error(e);
      }
    },
  });
  return new Response(body);
}
