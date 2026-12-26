/** One word of the roast, and the share of the speech that has passed when it ends (0 to 1). */
export type Word = { text: string; end: number };

/** Splits a roast into words, each weighted by its length, since longer words take longer to say. */
export function words(text: string): Word[] {
  const parts = text.replace(/`/g, "").split(/\s+/).filter(Boolean);
  const weight = (w: string) => [...w].length + 1.5;
  const total = parts.reduce((n, w) => n + weight(w), 0) || 1;
  let sum = 0;
  return parts.map((w) => ({ text: w, end: (sum += weight(w)) / total }));
}

/** The sentence a word belongs to, as a range of word positions. */
export function sentenceAt(list: Word[], at: number): [number, number] {
  const ends = (i: number) => /[.!?।]["'”’)]*$/.test(list[i].text);
  let from = Math.max(0, Math.min(at, list.length - 1));
  let to = from;
  while (from > 0 && !ends(from - 1)) from--;
  while (to < list.length - 1 && !ends(to)) to++;
  return [from, to + 1];
}

/**
 * How much of the speech has been said at each frame of the audio, skipping the pauses.
 * This is what keeps the words in step with the voice without a transcript with times.
 */
export function speechCurve(samples: Float32Array, rate: number, frameMs = 20): number[] {
  const size = Math.max(1, Math.round((rate * frameMs) / 1000));
  const loud: number[] = [];
  for (let i = 0; i < samples.length; i += size) {
    let sum = 0;
    const end = Math.min(samples.length, i + size);
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    loud.push(Math.sqrt(sum / (end - i)));
  }
  const gate = Math.max(...loud, 0) * 0.06;
  let said = 0;
  const curve = loud.map((v) => (said += v > gate ? 1 : 0));
  return said ? curve.map((v) => v / said) : curve;
}

/** Bar heights (0 to 1) for a small waveform. */
export function peaks(samples: Float32Array, bars: number): number[] {
  const size = Math.max(1, Math.floor(samples.length / bars));
  const out = Array.from({ length: bars }, (_, b) => {
    let top = 0;
    for (let i = b * size; i < Math.min(samples.length, (b + 1) * size); i += 8) top = Math.max(top, Math.abs(samples[i]));
    return top;
  });
  const max = Math.max(...out) || 1;
  return out.map((v) => v / max);
}
