import { Sentry } from "./sentry";

/** AssemblyAI TTS-1.1 (Dec 9 2026): 25 languages incl. Hindi, watermark on every clip. */
export async function speakHindi(text: string): Promise<ArrayBuffer> {
  const key = process.env.ASSEMBLYAI_API_KEY;
  if (!key) throw new Error("ASSEMBLYAI_API_KEY is not set");
  return Sentry.startSpan(
    {
      op: "http.client",
      name: "assemblyai tts-1.1 hindi",
      attributes: { "tts.model": "assemblyai-tts-1-1", "tts.chars": text.length },
    },
    async (span) => {
      const res = await fetch("https://tts.us.assemblyai.com/v1/speech", {
        method: "POST",
        headers: { Authorization: key, "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          model_id: "assemblyai-tts-1-1",
          voice_id: "aai-shubham",
          language: "hindi",
          container: "wav",
          stream: false,
        }),
      });
      if (!res.ok) throw new Error(`AssemblyAI TTS ${res.status}: ${(await res.text()).slice(0, 300)}`);
      span.setAttribute("tts.billed_characters", Number(res.headers.get("x-tts-billed-characters") ?? 0));
      span.setAttribute("tts.audio_ms", Number(res.headers.get("x-tts-audio-duration-ms") ?? 0));
      return res.arrayBuffer();
    },
  );
}
