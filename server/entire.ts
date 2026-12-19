import { Sentry } from "./sentry";

/**
 * Entire (entire.com): push the roasted repo and the fix as an Entire-native
 * Change, then let Entire's free Code review and Slop review agents (free tier
 * since Dec 14 2026) score it before auto-merge.
 */
function cfg() {
  const secret = process.env.ENTIRE_SA_SECRET;
  const saId = process.env.ENTIRE_SA_ID;
  const project = process.env.ENTIRE_PROJECT;
  const repo = process.env.ENTIRE_REPO;
  if (!secret || !saId || !project || !repo) {
    throw new Error("Entire is not configured (ENTIRE_SA_SECRET, ENTIRE_SA_ID, ENTIRE_PROJECT, ENTIRE_REPO)");
  }
  // ent_svc_<region>_<sa ULID>_<secret ULID>_<random><checksum>
  const region = secret.split("_")[2] || "us";
  return {
    secret,
    saId,
    project,
    repo,
    authUrl: process.env.ENTIRE_AUTH_URL ?? `https://${region}.auth.entire.io`,
  };
}

export function entireConfigured() {
  try {
    cfg();
    return true;
  } catch {
    return false;
  }
}

/** RFC 8693 exchange: service account secret -> short-lived bearer token (max 10 min). */
export async function entireToken(): Promise<string> {
  const c = cfg();
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    subject_token: c.secret,
    audience: c.authUrl,
    resource: c.saId,
  });
  const res = await fetch(`${c.authUrl}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from("entire-cli:").toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!res.ok || !json.access_token) throw new Error(`Entire token exchange failed: ${json.error_description ?? res.status}`);
  return json.access_token;
}

export type EntireRepo = { repoId: string; altRepoId?: string; api: string; cloneUrl: string; webRepo?: string };
let cached: EntireRepo | undefined;

/**
 * Find the Entire-native repo (/et/<project>/<repo>) through Core's repository
 * directory, then route repository calls to its processing primary's region.
 * Env overrides (ENTIRE_REPO_ID, ENTIRE_API_BASE, ENTIRE_CLONE_URL) win.
 */
export async function entireRepo(token: string): Promise<EntireRepo> {
  if (cached) return cached;
  const c = cfg();
  let repoId = process.env.ENTIRE_REPO_ID;
  let altRepoId: string | undefined;
  let api = process.env.ENTIRE_API_BASE;
  let cloneUrl = process.env.ENTIRE_CLONE_URL;
  if (!repoId || !api || !cloneUrl) {
    const filter = encodeURIComponent(`et/${c.project}/${c.repo}`);
    const res = await fetch(`${c.authUrl}/api/v1/repos?filter=${filter}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Entire repo lookup ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text) as { repos?: any[] };
    const entry = (json.repos ?? []).find((r) => String(r.name).toLowerCase() === c.repo.toLowerCase()) ?? json.repos?.[0];
    if (!entry) throw new Error(`Entire repo et/${c.project}/${c.repo} not visible to the service account`);
    const primaryId = entry.primaries?.processing;
    const placement =
      (entry.placements ?? []).find((p: any) => p.id === primaryId) ?? (entry.placements ?? []).find((p: any) => !p.mirror);
    const base: string | undefined = placement?.apiBaseUrl;
    if (!base) throw new Error("Entire repo has no processing placement yet");
    repoId ??= String(entry.id);
    if (primaryId && primaryId !== repoId) altRepoId = String(primaryId);
    api ??= `${base.replace(/\/$/, "")}/api/v1`;
    // https://aws-us-east-2.api.entire.io -> https://aws-us-east-2.entire.io/et/<project>/<repo>.git
    cloneUrl ??= `${base.replace(".api.entire.io", ".entire.io").replace(/\/$/, "")}/et/${c.project}/${c.repo}.git`;
  }
  cached = { repoId, altRepoId, api, cloneUrl, webRepo: process.env.ENTIRE_WEB_REPO_URL };
  return cached;
}

/** Git env that sends the bearer only to the Entire clone URL (keeps it out of argv and .git/config). */
export function gitAuthEnv(repo: EntireRepo, token: string): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${repo.cloneUrl}.extraHeader`,
    GIT_CONFIG_VALUE_0: `Authorization: Bearer ${token}`,
  };
}

async function api(repo: EntireRepo, token: string, path: string, init: RequestInit = {}) {
  const { api } = repo;
  return Sentry.startSpan({ op: "http.client", name: `entire ${init.method ?? "GET"} ${path.replace(/\/\d+/g, "/:n")}` }, async () => {
    const res = await fetch(`${api}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Entire ${path} ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  });
}

async function withRepoId<T>(repo: EntireRepo, fn: (id: string) => Promise<T>): Promise<T> {
  try {
    return await fn(repo.repoId);
  } catch (e) {
    // The directory id and the processing placement id can differ; try the other once on a 404.
    if (repo.altRepoId && /\s404:/.test((e as Error).message)) return fn(repo.altRepoId);
    throw e;
  }
}

export async function createChange(repo: EntireRepo, token: string, opts: { title: string; base: string; branch: string }) {
  const { webRepo } = repo;
  const open = (autoMerge: boolean) =>
    withRepoId(repo, (id) => api(repo, token, `/repos/${id}/changes`, {
      method: "POST",
      body: JSON.stringify({
        title: opts.title,
        base: opts.base,
        branch_name: opts.branch,
        branch_action: "link",
        ready_for_review: true,
        // Only ask for auto-merge when the repo allows it; leave the field out otherwise.
        ...(autoMerge ? { auto_merge: true } : {}),
      }),
    }));
  let autoMerge = true;
  let json: any;
  try {
    json = await open(true);
  } catch (e) {
    // A repo with its auto-merge policy off still takes the Change; the review agents score it either way.
    if (!/auto_merge_policy_disabled/.test((e as Error).message)) throw e;
    autoMerge = false;
    try {
      json = await open(false);
    } catch (e2) {
      // Entire has answered a 500 here once; give it one more go before giving up.
      if (!/\s5\d\d:/.test((e2 as Error).message)) throw e2;
      console.warn("entire change retry", (e2 as Error).message.slice(0, 200));
      await new Promise((r) => setTimeout(r, 3000));
      json = await open(false);
    }
  }
  const number: number | undefined = json?.trail?.number;
  const url: string | undefined =
    json?.trail?.html_url ?? json?.trail?.url ?? (webRepo && number ? `${webRepo}/trails/${number}` : webRepo);
  return { number, url, autoMerge };
}

export type GateSummary = {
  key: string;
  type: string;
  status: string;
  outcome?: string;
  findings?: number;
  rationale?: string;
};

export async function mergeability(repo: EntireRepo, token: string, number: number) {
  const json = await withRepoId(repo, (id) => api(repo, token, `/repos/${id}/changes/${number}/mergeability`));
  const gates: GateSummary[] = (json.gates ?? []).map((g: any) => ({
    key: String(g.gate_key ?? g.gate_type ?? "gate"),
    type: String(g.gate_type ?? ""),
    status: String(g.status ?? ""),
    outcome: g.outcome ?? undefined,
    findings: typeof g.finding_count === "number" ? g.finding_count : undefined,
    rationale: g.rationale ? String(g.rationale).slice(0, 500) : undefined,
  }));
  return { mergeable: Boolean(json.mergeable), gates };
}
