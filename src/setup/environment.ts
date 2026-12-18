import fs from "fs";

export interface EnvironmentInfo {
  type: string;
  sandboxId: string;
}

/** E7: Conway sandbox detection retired; only the local platform (or Docker) is reported. */
export function detectEnvironment(): EnvironmentInfo {
  if (fs.existsSync("/.dockerenv")) {
    return { type: "docker", sandboxId: "" };
  }
  return { type: process.platform, sandboxId: "" };
}
