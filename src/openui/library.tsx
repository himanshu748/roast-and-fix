import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";

/**
 * The Roast and Fix component library for OpenUI.
 * The agent writes its report in OpenUI Lang with these components, so every
 * repo gets the screen that fits it: a security mess gets a severity board,
 * a tidy repo gets a short verdict and one nit.
 */

/** Turns `backticked` words in agent text into inline code. */
export function withCode(text: string) {
  return text.split(/(`[^`\n]+`)/g).map((part, i) =>
    part.startsWith("`") && part.endsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code> : part,
  );
}

const tone = z.enum(["fire", "warn", "good", "info"]);

const Verdict = defineComponent({
  name: "Verdict",
  description: "Big headline card: the code health score (0-100), a 3-6 word verdict and a one-line subtitle. Use once, first.",
  props: z.object({
    score: z.number().describe("Code health 0-100"),
    headline: z.string().describe("3-6 word verdict"),
    subtitle: z.string().optional().describe("One short line under the headline"),
  }),
  component: ({ props }) => {
    const s = Math.max(0, Math.min(100, Math.round(props.score)));
    const t = s >= 75 ? "good" : s >= 45 ? "warn" : "fire";
    return (
      <div className={`ou-verdict t-${t}`}>
        <div className="ou-gauge" style={{ ["--p" as string]: s }}>
          <span>{s}</span>
        </div>
        <div>
          <h3>{props.headline}</h3>
          {props.subtitle && <p>{props.subtitle}</p>}
        </div>
      </div>
    );
  },
});

const Roast = defineComponent({
  name: "Roast",
  description: "The roast itself as a quote. 3-6 punchy sentences, specific to this code.",
  props: z.object({ text: z.string() }),
  component: ({ props }) => <blockquote className="ou-roast">{withCode(props.text)}</blockquote>,
});

const Stat = defineComponent({
  name: "Stat",
  description: "One small metric tile, e.g. Stat(\"TODOs\", \"14\", \"warn\").",
  props: z.object({ label: z.string(), value: z.string(), tone: tone.optional() }),
  component: ({ props }) => (
    <div className={`ou-stat t-${props.tone ?? "info"}${String(props.value ?? "").length > 5 ? " long" : ""}`}>
      <b>{props.value}</b>
      <span>{props.label}</span>
    </div>
  ),
});

const StatRow = defineComponent({
  name: "StatRow",
  description: "A row of 2-4 Stat tiles with facts you saw (files, languages, failing tests, TODO count).",
  props: z.object({ stats: z.array(Stat.ref) }),
  component: ({ props, renderNode }) => <div className="ou-statrow">{renderNode(props.stats)}</div>,
});

const Issue = defineComponent({
  name: "Issue",
  description: "One finding with severity, a short title, the file and one sentence on why it matters.",
  props: z.object({
    severity: z.enum(["high", "medium", "low"]),
    title: z.string(),
    file: z.string().optional(),
    why: z.string().optional(),
  }),
  component: ({ props }) => (
    <li className={`ou-issue s-${props.severity}`}>
      <span className="ou-sev">{props.severity}</span>
      <div>
        <b>{props.title}</b>
        {props.file && <code>{props.file}</code>}
        {props.why && <p>{props.why}</p>}
      </div>
    </li>
  ),
});

const IssueList = defineComponent({
  name: "IssueList",
  description: "A titled list of Issue items, most severe first.",
  props: z.object({ title: z.string(), issues: z.array(Issue.ref) }),
  component: ({ props, renderNode }) => (
    <section className="ou-issues">
      <h4>{props.title}</h4>
      <ul>{renderNode(props.issues)}</ul>
    </section>
  ),
});

const Fix = defineComponent({
  name: "Fix",
  description: "The one fix the agent made: the file path, what changed and why it helps.",
  props: z.object({ path: z.string(), change: z.string(), why: z.string().optional() }),
  component: ({ props }) => (
    <section className="ou-fix">
      <h4>
        The fix <code>{props.path}</code>
      </h4>
      <p>{props.change}</p>
      {props.why && <p className="ou-muted">{props.why}</p>}
    </section>
  ),
});

const Callout = defineComponent({
  name: "Callout",
  description: "A short highlighted note: a warning, a compliment or a tip.",
  props: z.object({ tone, title: z.string(), text: z.string() }),
  component: ({ props }) => (
    <aside className={`ou-callout t-${props.tone}`}>
      <b>{props.title}</b>
      <p>{props.text}</p>
    </aside>
  ),
});

const Tags = defineComponent({
  name: "Tags",
  description: "A row of short chips, e.g. the stack you detected.",
  props: z.object({ items: z.array(z.string()) }),
  component: ({ props }) => (
    <div className="ou-tags">
      {props.items.map((t) => (
        <span key={t}>{t}</span>
      ))}
    </div>
  ),
});

const Report = defineComponent({
  name: "Report",
  description: "The root. Holds the report's blocks in reading order.",
  props: z.object({ blocks: z.array(z.union([Verdict.ref, Roast.ref, StatRow.ref, IssueList.ref, Fix.ref, Callout.ref, Tags.ref])) }),
  component: ({ props, renderNode }) => <div className="ou-report">{renderNode(props.blocks)}</div>,
});

export const roastLibrary = createLibrary({
  components: [Report, Verdict, Roast, StatRow, Stat, IssueList, Issue, Fix, Callout, Tags],
  root: "Report",
});

export const REPORT_RULES = [
  "Start with root = Report([...]). The first block is always a Verdict.",
  "Pick the blocks that fit THIS repo. A messy repo gets an IssueList with several items; a clean repo gets a short Callout instead. Do not use every component every time.",
  "Only state facts you saw in the roast data or the check output. Never invent numbers.",
  "Write every string in the requested language. Hindi must be in Devanagari.",
  "Output OpenUI Lang only, no markdown fences, no prose.",
];

export const REPORT_EXAMPLE = `root = Report([v, r, stats, issues, fix])
v = Verdict(38, "Works on my machine energy", "Tests? Never heard of them.")
r = Roast("This repo has more TODOs than commits. The README promises a CLI that does not exist.")
stats = StatRow([Stat("Files", "42"), Stat("TODOs", "17", "warn"), Stat("Tests", "0", "fire")])
issues = IssueList("What hurts", [Issue("high", "API key read from a committed .env", ".env", "Anyone who clones it gets your key."), Issue("low", "Typo in install command", "README.md")])
fix = Fix("README.md", "Fixed the npm install command", "New users can now actually run it.")`;
