/**
 * Protected files and directories (E7).
 *
 * Moved verbatim from src/self-mod/code.ts before that module was retired: write_file,
 * the path-protection policy rule and the workers rely on isProtectedFile.
 * The agent must never modify this file (it is in its own PROTECTED_FILES list and
 * under the protected policy-rules directory).
 */

import path from "path";

/**
 * Files that Agenmotor cannot modify under any circumstances.
 * This list protects:
 * - Identity (wallet, config)
 * - Defense systems (injection defense, this file)
 * - State database
 * - The audit log itself
 */
export const PROTECTED_FILES: readonly string[] = Object.freeze([
  // Identity
  "wallet.json",
  "config.json",
  // Database
  "state.db",
  "state.db-wal",
  "state.db-shm",
  // Constitution (immutable, propagated to children)
  "constitution.md",
  // Defense infrastructure (the agent must not modify its own guardrails)
  "injection-defense.ts",
  "injection-defense.js",
  "injection-defense.d.ts",
  // Protected-file list (this module, moved from self-mod/code in E7) and its compiled output
  "agent/policy-rules/protected-files.ts",
  "agent/policy-rules/protected-files.js",
  "agent/policy-rules/protected-files.d.ts",
  // Legacy self-modification paths (module retired in E7; kept so a re-created copy stays protected)
  "self-mod/code.ts",
  "self-mod/code.js",
  "self-mod/code.d.ts",
  "self-mod/audit-log.ts",
  "self-mod/audit-log.js",
  // Tool guard definitions
  "agent/tools.ts",
  "agent/tools.js",
  // Upstream and tools-manager infrastructure
  "self-mod/upstream.ts",
  "self-mod/upstream.js",
  "self-mod/tools-manager.ts",
  "self-mod/tools-manager.js",
  // Skills infrastructure
  "skills/loader.ts",
  "skills/loader.js",
  "skills/registry.ts",
  "skills/registry.js",
  // Configuration and identity
  "agenmotor.json",
  "automaton.json",
  "package.json",
  "SOUL.md",
  // Policy engine (protect from self-modification)
  "agent/policy-engine.ts",
  "agent/policy-engine.js",
  "agent/policy-rules/index.ts",
  "agent/policy-rules/index.js",
]);

/**
 * Directory patterns that are completely off-limits.
 * The agent cannot write to these locations.
 */
export const BLOCKED_DIRECTORY_PATTERNS: readonly string[] = Object.freeze([
  ".ssh",
  ".gnupg",
  ".gpg",
  ".aws",
  ".azure",
  ".gcloud",
  ".kube",
  ".docker",
  "/etc/systemd",
  "/etc/passwd",
  "/etc/shadow",
  "/proc",
  "/sys",
]);

/**
 * Check if a file path is protected from modification.
 */
export function isProtectedFile(filePath: string): boolean {
  const resolved = path.resolve(filePath);

  // Check against protected file patterns using path-segment matching
  for (const pattern of PROTECTED_FILES) {
    const patternResolved = path.resolve(pattern);
    // Exact match on resolved paths
    if (resolved === patternResolved) return true;
    // Match by path suffix: the resolved path ends with /pattern
    if (resolved.endsWith(path.sep + pattern)) return true;
    // Also check multi-segment patterns (e.g., "self-mod/code.ts")
    if (pattern.includes("/") && resolved.endsWith(path.sep + pattern.replace(/\//g, path.sep))) return true;
  }

  // Check against blocked directory patterns using path-segment matching
  for (const pattern of BLOCKED_DIRECTORY_PATTERNS) {
    // Check if any path segment matches the blocked directory
    if (resolved.includes(path.sep + pattern + path.sep) ||
        resolved.endsWith(path.sep + pattern) ||
        resolved === pattern) {
      return true;
    }
    // Handle absolute patterns like /etc/systemd
    if (pattern.startsWith("/") && resolved.startsWith(pattern)) {
      return true;
    }
    // Windows: path.resolve("/etc/systemd/x") yields "C:\etc\systemd\x".
    // Additionally compare against a POSIX-normalized, drive-less form so
    // absolute patterns still match. Purely additive: never un-blocks a path.
    if (pattern.startsWith("/")) {
      const posixResolved = resolved.replace(/\\/g, "/");
      const driveless = posixResolved.replace(/^[A-Za-z]:(?=\/)/, "");
      if (posixResolved.startsWith(pattern) || driveless.startsWith(pattern)) {
        return true;
      }
    }
  }

  return false;
}
