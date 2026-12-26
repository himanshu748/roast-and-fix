import { useEffect, useMemo, useRef, useState } from "react";
import { peaks, sentenceAt, speechCurve, words } from "./caption";

const BARS = 56;
/** Drawn until the real sound is read, and kept if the browser can't read it. */
const RESTING = Array.from({ length: BARS }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));

/** Plays the recorded roast and says how far through the words it is. */
function useVoice(src: string | null | undefined, text: string, eager: boolean) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [bars, setBars] = useState(RESTING);
  const curve = useRef<number[]>([]);
  const read = useRef<string | null>(null);
  const list = useMemo(() => words(text), [text]);

  /** Reads the sound once, for a true waveform and for captions that skip the pauses. */
  const study = async () => {
    if (!src || read.current === src) return;
    read.current = src;
    try {
      const raw = await (await fetch(src)).arrayBuffer();
      const sound = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(raw);
      const samples = sound.getChannelData(0);
      curve.current = speechCurve(samples, sound.sampleRate);
      setBars(peaks(samples, BARS));
      setLength(sound.duration);
    } catch {
      /* The player still works, with evenly spaced captions. */
    }
  };
  useEffect(() => {
    if (eager) void study();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, eager]);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const meta = () => Number.isFinite(a.duration) && setLength(a.duration);
    const on = () => setPlaying(true);
    const off = () => setPlaying(false);
    const end = () => {
      a.currentTime = 0;
      setTime(0);
    };
    const events: [string, () => void][] = [["loadedmetadata", meta], ["durationchange", meta], ["play", on], ["pause", off], ["ended", end]];
    meta();
    events.forEach(([n, f]) => a.addEventListener(n, f));
    return () => events.forEach(([n, f]) => a.removeEventListener(n, f));
  }, [src]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      setTime(audio.current?.currentTime ?? 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const said = length ? curve.current[Math.min(curve.current.length - 1, Math.floor((time / length) * curve.current.length))] ?? time / length : 0;
  const started = time > 0;
  const at = started ? Math.max(0, list.findIndex((w) => w.end >= said - 1e-6)) : -1;

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    void study();
    if (a.paused) a.play().catch(() => setPlaying(false));
    else a.pause();
  };
  const seek = (t: number) => {
    if (!audio.current) return;
    audio.current.currentTime = t;
    setTime(t);
  };
  const seekWord = (i: number) => {
    const target = i ? list[i - 1].end : 0;
    const c = curve.current;
    const k = c.length ? Math.max(0, c.findIndex((v) => v >= target)) / c.length : target;
    seek(k * length);
    void audio.current?.play().catch(() => {});
  };
  return { audio, playing, time, length, bars, list, at, started, toggle, seek, seekWord };
}

const clock = (x: number) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, "0")}`;

function PlayButton({ playing, onClick }: { playing: boolean; onClick: () => void }) {
  return (
    <button type="button" className={playing ? "play on" : "play"} onClick={onClick} aria-label={playing ? "Pause the roast" : "Play the roast"}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path className="i-play" fill="currentColor" d="M8 5v14l11-7z" />
        <path className="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z" />
      </svg>
    </button>
  );
}

/** The roast as big words that light up as the voice says them. Pressing a word plays from there. */
export function SpokenRoast({ src, text, hindi }: { src?: string | null; text: string; hindi: boolean }) {
  const v = useVoice(src, text, true);
  return (
    <section className={`spoken ${v.playing ? "on" : ""} ${v.started ? "started" : ""}`} aria-label="The roast">
      <blockquote lang={hindi ? "hi" : undefined}>
        <span className="sr">{text}</span>
        <span aria-hidden="true">
          {v.list.map((w, i) => (
            <span key={i} className={i < v.at ? "w said" : i === v.at ? "w now" : "w"} onClick={src ? () => v.seekWord(i) : undefined}>
              {w.text}{" "}
            </span>
          ))}
        </span>
      </blockquote>
      {src && (
        <div className="deck">
          <audio ref={v.audio} src={src} preload="metadata" />
          <PlayButton playing={v.playing} onClick={v.toggle} />
          <div className="wave">
            {v.bars.map((h, i) => (
              <i key={i} className={v.length && i / BARS < v.time / v.length ? "past" : ""} style={{ height: `${Math.max(8, h * 100)}%` }} />
            ))}
            <input type="range" min={0} max={v.length || 0} step={0.1} value={v.time} aria-label="Move through the roast" aria-valuetext={`${clock(v.time)} of ${clock(v.length)}`} onChange={(e) => v.seek(Number(e.target.value))} />
          </div>
          <time>{clock(v.started ? v.time : v.length)}</time>
          <SaveVoice src={src} />
        </div>
      )}
    </section>
  );
}

/** The sound is on another address, where a plain download link would only open it, so it is fetched first. */
function SaveVoice({ src }: { src: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const keep = async () => {
    setSaid("Saving");
    try {
      const got = await fetch(src);
      if (!got.ok) throw new Error(String(got.status));
      const url = URL.createObjectURL(await got.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: "roast.wav" });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaid(null);
    } catch {
      setSaid("Try again");
    }
  };
  return <button type="button" className="link save-voice" aria-live="polite" onClick={() => void keep()}>{said ?? "Save voice"}</button>;
}

/** The small version on the home page: a play button and the sentence being said. */
export function SpokenLine({ src, text }: { src?: string | null; text: string }) {
  const v = useVoice(src, text, false);
  const [from, to] = sentenceAt(v.list, Math.max(0, v.at));
  return (
    <div className={v.started ? "line-voice started" : "line-voice"}>
      {src && (
        <>
          <audio ref={v.audio} src={src} preload="none" />
          <PlayButton playing={v.playing} onClick={v.toggle} />
        </>
      )}
      <p key={from}>
        {v.list.slice(from, to).map((w, i) => (
          <span key={i} className={from + i < v.at ? "w said" : from + i === v.at ? "w now" : "w"}>{w.text} </span>
        ))}
      </p>
    </div>
  );
}
