/**
 * Accepts what people actually paste: owner/repo, github.com/owner/repo,
 * www., http(s)://, .git, a trailing slash, /tree/main/..., ?tab=... or #readme.
 * Returns the canonical https://github.com/owner/repo, or null.
 */
export function normalizeRepo(input: string): string | null {
  const s = input.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const m = s.match(/^(?:github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[\/?#].*)?$/i);
  if (!m || m[2] === "." || m[2] === "..") return null;
  return `https://github.com/${m[1]}/${m[2]}`;
}
