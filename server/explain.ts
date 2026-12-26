/** The agent changing its mind mid-sentence. What came before it is about a fix that never shipped. */
const CHANGED_MIND = /^(?:(?:oh |but )?wait\b|hmm\b|scratch that\b|on second thought\b|actually,|no,)[\s,.:!-]*/i;

/** Keeps a fix explanation to its first two plain sentences, so the agent's working notes never reach the page. */
export function tidyExplanation(text: string | undefined): string {
  if (!text) return "";
  // Split only where a stop is followed by a space or the end, so ".eslintcache" or "v1.2" stay whole.
  let sentences = text.split(/\n+/).flatMap((l) => l.trim().split(/(?<=[.!?])\s+/)).filter(Boolean);
  const turn = sentences.map((s) => CHANGED_MIND.test(s)).lastIndexOf(true);
  if (turn >= 0) {
    const rest = [sentences[turn].replace(CHANGED_MIND, ""), ...sentences.slice(turn + 1)].filter(Boolean);
    sentences = rest.length ? rest : sentences.slice(0, turn);
  }
  const plain = sentences.filter((s) => !/^(okay|ok|let me|let's|i will|i'll|i need|i should|first|now|thinking)\b/i.test(s));
  return (plain.length ? plain : sentences).slice(0, 2).join(" ").trim().slice(0, 300);
}
