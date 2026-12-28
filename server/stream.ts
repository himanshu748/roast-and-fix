/**
 * Reading a model's answer as it is written, and not waiting on a model that says nothing.
 *
 * The old loop raced reader.read() against a timer. When the last try lost that race it called
 * reader.read() again while the first read was still waiting, so the first chunk went to a promise
 * nobody was listening to and the report lost its opening lines. Here each model has one reader and
 * one loop that owns it, and whatever arrives before the first word is kept.
 */
export type Usage = { input: number; output: number };
/** Milliseconds since this model was asked. A first chunk can be metadata only, so it isn't the first word. */
export type Marks = { headers: number; chunk: number; word: number };
export type Opened = { res: Response; model: string };

/** Internal report server-sent events, parsed from chunks that can break anywhere, even inside a letter. */
export class SseText {
  text = "";
  finish = "";
  usage: Usage = { input: 0, output: 0 };
  #buf = "";
  #decoder = new TextDecoder();

  push(bytes?: Uint8Array) {
    this.#buf += bytes ? this.#decoder.decode(bytes, { stream: true }) : `${this.#decoder.decode()}\n`;
    let nl: number;
    while ((nl = this.#buf.indexOf("\n")) >= 0) {
      const line = this.#buf.slice(0, nl).trim();
      this.#buf = this.#buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const json = JSON.parse(line.slice(5));
      const candidate = json.candidates?.[0];
      for (const p of candidate?.content?.parts ?? []) if (p.text && !p.thought) this.text += p.text;
      if (candidate?.finishReason) this.finish = candidate.finishReason;
      if (json.usageMetadata) {
        const u = json.usageMetadata;
        this.usage = {
          input: u.promptTokenCount ?? this.usage.input,
          output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
        };
      }
    }
  }
}

function within<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error(msg)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export class Talk {
  readonly sse = new SseText();
  readonly marks: Marks = { headers: 0, chunk: 0, word: 0 };
  constructor(
    readonly model: string,
    private reader: ReadableStreamDefaultReader<Uint8Array>,
    private asked: number,
  ) {
    this.marks.headers = Date.now() - asked;
  }

  /** Reads one chunk. False when the model is done. */
  async next(): Promise<boolean> {
    const { done, value } = await this.reader.read();
    this.marks.chunk ||= Date.now() - this.asked;
    this.sse.push(done ? undefined : value);
    if (this.sse.text.trim()) this.marks.word ||= Date.now() - this.asked;
    return !done;
  }

  /** Reads until there is a word to show. */
  async firstWord(): Promise<this> {
    while (!this.marks.word) {
      if (!(await this.next()) && !this.marks.word) throw new Error(`${this.model} finished without a word`);
    }
    return this;
  }

  /** Reads the rest. A model that stops talking for idleMs, or ends without saying it was done, is an error. */
  async rest(onText: (text: string) => Promise<unknown>, idleMs = 30_000) {
    await onText(this.sse.text);
    while (await within(this.next(), idleMs, `${this.model} went quiet halfway`)) await onText(this.sse.text);
    if (this.sse.finish !== "STOP") throw new Error(`${this.model} stopped early (${this.sse.finish || "no finish reason"})`);
  }
}

/**
 * Asks one model. If it hasn't said a word after hedgeMs, or it fails, the next one is asked as well
 * and the first to speak wins. Nobody is dropped before somebody has answered, so waiting is never
 * thrown away: if every model is slow, the least slow one still delivers. The caller calls stop()
 * when it has the whole answer, which cancels the models that lost.
 */
export async function firstToSpeak(
  ask: (signal: AbortSignal) => Promise<Opened>,
  { hedgeMs, asks = 3 }: { hedgeMs: number; asks?: number },
): Promise<{ talk: Talk; asked: number; stop: () => void }> {
  const running: AbortController[] = [];
  const errors: Error[] = [];
  return new Promise((yes, no) => {
    let settled = false;
    let open = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      clearTimeout(timer);
      if (settled || running.length >= asks) return;
      const ctrl = new AbortController();
      running.push(ctrl);
      open++;
      if (Number.isFinite(hedgeMs)) timer = setTimeout(next, hedgeMs);
      const at = Date.now();
      ask(ctrl.signal)
        .then(async ({ res, model }) => {
          if (!res.ok || !res.body) throw new Error(`Model stream ${res.status}: ${(await res.text()).slice(0, 300)}`);
          return new Talk(model, res.body.getReader(), at).firstWord();
        })
        .then(
          (talk) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            yes({ talk, asked: running.length, stop: () => running.forEach((c) => c.abort()) });
          },
          (e: Error) => {
            open--;
            if (settled) return;
            errors.push(e);
            next(); // don't sit out the timer when this one has already failed
            if (!open) {
              settled = true;
              clearTimeout(timer);
              no(errors[0]);
            }
          },
        );
    };
    next();
  });
}
