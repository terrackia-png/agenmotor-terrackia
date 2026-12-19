/**
 * Local execution client (E7).
 *
 * Replaces the Conway API client. It only keeps what Agenmotor uses locally:
 * running a shell command and reading/writing files on this machine. There is no
 * remote sandbox, no credits API and no network access in this module.
 * The behaviour is the same as the old client's local branch (empty sandboxId).
 */

import { execSync } from "child_process";
import fs from "fs";
import nodePath from "path";
import os from "node:os";
import { expandHomePath } from "./home-dir.js";
import type { ExecResult, LocalExecClient } from "../types.js";

export function createLocalExecClient(): LocalExecClient {
  const exec = async (command: string, timeout?: number): Promise<ExecResult> => {
    try {
      const stdout = execSync(command, {
        timeout: timeout || 30_000,
        encoding: "utf-8",
        maxBuffer: 10 * 1024 * 1024,
        cwd: process.env.HOME || os.homedir(),
      });
      return { stdout: stdout || "", stderr: "", exitCode: 0 };
    } catch (err: any) {
      return {
        stdout: err.stdout || "",
        stderr: err.stderr || err.message || "",
        exitCode: err.status ?? 1,
      };
    }
  };

  const resolveLocalPath = (filePath: string): string =>
    filePath.startsWith("~")
      ? expandHomePath(filePath, process.env.HOME || "/root")
      : filePath;

  const writeFile = async (filePath: string, content: string): Promise<void> => {
    const resolved = resolveLocalPath(filePath);
    const dir = nodePath.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(resolved, content, "utf-8");
  };

  const readFile = async (filePath: string): Promise<string> =>
    fs.readFileSync(resolveLocalPath(filePath), "utf-8");

  return { exec, writeFile, readFile };
}
