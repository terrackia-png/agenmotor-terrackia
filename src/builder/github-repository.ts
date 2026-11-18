/**
 * Read-only GitHub repository bridge for the remote Qwen builder.
 *
 * The GitHub token stays in the Agenmotor tool host (Windows), never in the
 * Kaggle inference request or model context. Writes remain local workspace
 * operations; publishing them to GitHub requires a separate human-approved task.
 */
const API = "https://api.github.com";
const DEFAULT_REPO = "terrackia-png/agenmotor-terrackia";
const DEFAULT_BRANCH = "feat/qwen-kaggle-remote-constructor";
const MAX_FILE_BYTES = 100_000;

function configuration() {
  const token = process.env.TERRACKIA_GITHUB_TOKEN?.trim();
  const repo = process.env.TERRACKIA_GITHUB_REPO?.trim() || DEFAULT_REPO;
  const branch = process.env.TERRACKIA_GITHUB_BRANCH?.trim() || DEFAULT_BRANCH;
  if (!token) throw new Error("TERRACKIA_GITHUB_TOKEN is required for Qwen GitHub read access.");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("TERRACKIA_GITHUB_REPO must be owner/repository.");
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes("..") || branch.startsWith("/") || branch.endsWith("/")) {
    throw new Error("TERRACKIA_GITHUB_BRANCH is invalid.");
  }
  if (["main", "master"].includes(branch.toLowerCase())) {
    throw new Error("Qwen GitHub access is restricted to a feature branch, never the default branch.");
  }
  return { token, repo, branch };
}

async function githubRequest(url: string): Promise<any> {
  const { token } = configuration();
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Terrackia-Agenmotor-Qwen-Builder",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`GitHub read failed (HTTP ${response.status}): ${detail}`);
  }
  return response.json();
}

async function assertFeatureBranch(repo: string, branch: string): Promise<void> {
  const metadata = await githubRequest(`${API}/repos/${repo}`);
  if (typeof metadata?.default_branch === "string" && metadata.default_branch === branch) {
    throw new Error("Qwen GitHub access is restricted to a feature branch; the repository default branch is read-protected.");
  }
}

function validateRepoPath(input: string): string {
  if (typeof input !== "string" || !input.trim() || input.length > 400) {
    throw new Error("GitHub path is required and must be at most 400 characters.");
  }
  const normalized = input.replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    normalized.startsWith("/") ||
    normalized.split("/").some((part) => !part || part === "." || part === "..") ||
    normalized.includes("\0") ||
    /(^|\/)(\.env(?:\.|$)|\.git|node_modules|\.ssh|\.aws|\.kube|\.npmrc|\.yarnrc\.yml)(\/|$)/i.test(normalized) ||
    /(^|\/)(wallet\.json|automaton\.json|config\.json|credentials?[^/]*|secrets?[^/]*|private-key[^/]*|[^/]+\.(?:pem|key|p12|pfx))$/i.test(normalized)
  ) {
    throw new Error("GitHub path is outside the Qwen-safe repository read allowlist.");
  }
  return normalized;
}

export async function listGitHubRepositoryFiles(): Promise<string> {
  const { repo, branch } = configuration();
  await assertFeatureBranch(repo, branch);
  const branchInfo = await githubRequest(`${API}/repos/${repo}/branches/${encodeURIComponent(branch)}`);
  const sha = branchInfo?.commit?.commit?.tree?.sha;
  if (!sha) throw new Error("GitHub branch response did not include a tree SHA.");
  const tree = await githubRequest(`${API}/repos/${repo}/git/trees/${sha}?recursive=1`);
  if (tree?.truncated) throw new Error("GitHub repository tree is truncated; narrow the inspection to a subdirectory.");
  const paths = (tree?.tree ?? [])
    .filter((entry: any) => entry.type === "blob" && typeof entry.path === "string")
    .map((entry: any) => entry.path as string)
    .filter((filePath: string) => {
      try { validateRepoPath(filePath); return true; } catch { return false; }
    });
  return JSON.stringify({ repository: repo, branch, fileCount: paths.length, paths: paths.slice(0, 500) });
}

export async function readGitHubRepositoryFile(input: string): Promise<string> {
  const { repo, branch } = configuration();
  await assertFeatureBranch(repo, branch);
  const filePath = validateRepoPath(input);
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const result = await githubRequest(
    `${API}/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
  );
  if (result?.type !== "file" || result?.encoding !== "base64" || typeof result?.content !== "string") {
    throw new Error("GitHub path is not a readable regular file.");
  }
  const content = Buffer.from(result.content.replace(/\n/g, ""), "base64").toString("utf8");
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
    throw new Error("GitHub file exceeds the 100 KB builder read limit.");
  }
  return content;
}

export function getGitHubRepositoryContext(): { repository: string; branch: string } {
  const { repo, branch } = configuration();
  return { repository: repo, branch };
}
