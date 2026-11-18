import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getGitHubRepositoryContext,
  listGitHubRepositoryFiles,
  readGitHubRepositoryFile,
} from "../../builder/github-repository.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Qwen GitHub read-only bridge", () => {
  it("requires a token and rejects the default branch", () => {
    vi.stubEnv("TERRACKIA_GITHUB_TOKEN", "");
    expect(() => getGitHubRepositoryContext()).toThrow("TERRACKIA_GITHUB_TOKEN is required");

    vi.stubEnv("TERRACKIA_GITHUB_TOKEN", "test-token");
    vi.stubEnv("TERRACKIA_GITHUB_BRANCH", "main");
    expect(() => getGitHubRepositoryContext()).toThrow("restricted to a feature branch");
  });

  it("lists only the configured feature branch", async () => {
    vi.stubEnv("TERRACKIA_GITHUB_TOKEN", "test-token");
    vi.stubEnv("TERRACKIA_GITHUB_REPO", "terrackia-png/agenmotor-terrackia");
    vi.stubEnv("TERRACKIA_GITHUB_BRANCH", "feat/qwen-kaggle-remote-constructor");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ default_branch: "main" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        commit: { commit: { tree: { sha: "tree-sha" } } },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        truncated: false,
        tree: [
          { type: "blob", path: "README.md" },
          { type: "blob", path: ".env" },
          { type: "tree", path: "src" },
        ],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = JSON.parse(await listGitHubRepositoryFiles());
    expect(result.repository).toBe("terrackia-png/agenmotor-terrackia");
    expect(result.branch).toBe("feat/qwen-kaggle-remote-constructor");
    expect(result.paths).toEqual(["README.md"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const requestInit = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((requestInit.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("reads base64 file contents and blocks sensitive paths before network access", async () => {
    vi.stubEnv("TERRACKIA_GITHUB_TOKEN", "test-token");
    vi.stubEnv("TERRACKIA_GITHUB_BRANCH", "feat/qwen-kaggle-remote-constructor");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ default_branch: "main" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
      type: "file",
      encoding: "base64",
      content: Buffer.from("# Existing Terrackia").toString("base64"),
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(readGitHubRepositoryFile(".env")).rejects.toThrow("outside the Qwen-safe");
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(readGitHubRepositoryFile("README.md")).resolves.toBe("# Existing Terrackia");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
