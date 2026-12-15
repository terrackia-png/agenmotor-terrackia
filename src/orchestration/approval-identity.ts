/**
 * Human identity for the approval console (E6.2, risk R11).
 *
 * A bearer credential proves possession of a secret, not that a person is acting. Every approval
 * route therefore needs a verified human identity in addition to the approval scope. Without a
 * valid identity nothing is approved: every verifier fails closed.
 *
 * Modes (TERRY_APPROVAL_IDENTITY):
 * - "local-console" (default): the approver sits at the creator's PC. Valid only when the gateway is
 *   bound to loopback, the TCP peer is loopback, and the request was not forwarded or relayed.
 * - "cloudflare-access": the approver authenticated with Cloudflare Access; the gateway checks the
 *   Access JWT (header Cf-Access-Jwt-Assertion). Signature checking is delegated to an injected
 *   JwtVerifyFn (designed for `jose`'s jwtVerify, which is NOT a dependency yet: pending decision).
 *   Without that function the mode refuses every approval.
 *
 * Any other value refuses every approval.
 */

export type HumanIdentityMethod = "local-console" | "cloudflare-access";

export interface HumanIdentity {
  method: HumanIdentityMethod;
  subject: string;
  email?: string;
}

export interface ApprovalRequestContext {
  headers: Record<string, string | string[] | undefined>;
  /** TCP peer address of the request (request.socket.remoteAddress). */
  remoteAddress?: string;
  /** True when the gateway itself is bound to a loopback address. */
  gatewayLoopback: boolean;
}

export interface HumanIdentityVerifier {
  readonly mode: string;
  /** Resolves with the verified identity or rejects with a HumanIdentityError. */
  verify(context: ApprovalRequestContext): Promise<HumanIdentity>;
}

export type HumanIdentityErrorCode =
  | "HUMAN_IDENTITY_REQUIRED"
  | "HUMAN_IDENTITY_INVALID"
  | "HUMAN_IDENTITY_NOT_AUTHORIZED"
  | "HUMAN_IDENTITY_VERIFIER_UNAVAILABLE";

export class HumanIdentityError extends Error {
  readonly code: HumanIdentityErrorCode;
  constructor(code: HumanIdentityErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
    this.name = "HumanIdentityError";
  }
}

/** Header the Agenmotor relay connector adds to every request it forwards from the Worker. */
export const RELAY_MARKER_HEADER = "x-terry-relay";
export const ACCESS_JWT_HEADER = "cf-access-jwt-assertion";
const FORWARDING_HEADERS = ["forwarded", "x-forwarded-for", "x-real-ip", "cf-connecting-ip", RELAY_MARKER_HEADER];
const MAX_JWT_LENGTH = 8192;
const DEFAULT_CLOCK_SKEW_SEC = 60;

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const value = address.toLowerCase();
  if (value === "::1") return true;
  const v4 = value.startsWith("::ffff:") ? value.slice(7) : value;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

function singleHeader(headers: ApprovalRequestContext["headers"], name: string): string | undefined {
  const value = headers[name];
  if (Array.isArray(value)) return value.length === 1 ? value[0] : undefined;
  return value;
}

/** Identity of the person at the creator's PC, using the loopback-only local approval console. */
export function createLocalConsoleVerifier(): HumanIdentityVerifier {
  return {
    mode: "local-console",
    async verify(context) {
      if (!context.gatewayLoopback) {
        throw new HumanIdentityError("HUMAN_IDENTITY_REQUIRED", "local console identity needs a loopback gateway");
      }
      if (!isLoopbackAddress(context.remoteAddress)) {
        throw new HumanIdentityError("HUMAN_IDENTITY_REQUIRED", "local console identity needs a loopback peer");
      }
      for (const name of FORWARDING_HEADERS) {
        if (context.headers[name] !== undefined) {
          throw new HumanIdentityError("HUMAN_IDENTITY_REQUIRED", "forwarded or relayed requests are not the local console");
        }
      }
      return { method: "local-console", subject: "local-operator" };
    },
  };
}

/** Refuses every approval; used when the configured mode cannot verify anyone. */
export function createUnavailableVerifier(mode: string, reason: string): HumanIdentityVerifier {
  return {
    mode,
    async verify() {
      throw new HumanIdentityError("HUMAN_IDENTITY_VERIFIER_UNAVAILABLE", reason);
    },
  };
}

/**
 * Signature/structure check of a JWT. Shape matches `jose`:
 *   (jwt, opts) => jwtVerify(jwt, keySet, opts)
 * It must verify the signature against the Access signing keys and reject on any failure.
 */
export type JwtVerifyFn = (
  jwt: string,
  options: { issuer: string; audience: string },
) => Promise<{ payload: Record<string, unknown> }>;

export interface CloudflareAccessConfig {
  /** Exact Access team origin, e.g. https://<team>.cloudflareaccess.com */
  teamDomain: string;
  /** Application Audience (AUD) tag of the Access application. */
  audience: string;
  /** Approver allowlist; required and non-empty. */
  allowedEmails: string[];
  verifyJwt: JwtVerifyFn;
  now?: () => number;
  clockSkewSec?: number;
}

export function validateAccessTeamDomain(value: string | undefined): string {
  let url: URL;
  try { url = new URL(String(value || "")); } catch { throw new Error("TERRY_ACCESS_TEAM_DOMAIN is invalid"); }
  const label = url.hostname.endsWith(".cloudflareaccess.com") ? url.hostname.slice(0, -".cloudflareaccess.com".length) : "";
  if (url.protocol !== "https:" || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
    || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash
    || String(value).replace(/\/$/, "") !== url.origin) {
    throw new Error("TERRY_ACCESS_TEAM_DOMAIN must be https://<team>.cloudflareaccess.com");
  }
  return url.origin;
}

export function createCloudflareAccessVerifier(config: CloudflareAccessConfig): HumanIdentityVerifier {
  const issuer = validateAccessTeamDomain(config.teamDomain);
  const audience = String(config.audience || "").trim();
  if (!/^[A-Za-z0-9]{16,128}$/.test(audience)) throw new Error("TERRY_ACCESS_AUD is invalid");
  const allowed = new Set(config.allowedEmails.map((email) => email.trim().toLowerCase()).filter(Boolean));
  if (allowed.size === 0) throw new Error("TERRY_APPROVER_EMAILS must list at least one approver");
  if (typeof config.verifyJwt !== "function") throw new Error("Access JWT verifier missing");
  const now = config.now ?? (() => Date.now());
  const skew = config.clockSkewSec ?? DEFAULT_CLOCK_SKEW_SEC;

  return {
    mode: "cloudflare-access",
    async verify(context) {
      const jwt = singleHeader(context.headers, ACCESS_JWT_HEADER);
      if (!jwt) throw new HumanIdentityError("HUMAN_IDENTITY_REQUIRED", "Cloudflare Access assertion missing");
      if (jwt.length > MAX_JWT_LENGTH || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jwt)) {
        throw new HumanIdentityError("HUMAN_IDENTITY_INVALID", "malformed assertion");
      }
      let payload: Record<string, unknown>;
      try {
        ({ payload } = await config.verifyJwt(jwt, { issuer, audience }));
      } catch {
        throw new HumanIdentityError("HUMAN_IDENTITY_INVALID", "signature or claims rejected");
      }
      // Defence in depth: re-check the claims ourselves, whatever the signature library did.
      const seconds = Math.floor(now() / 1000);
      const aud = payload.aud;
      const audOk = typeof aud === "string" ? aud === audience : Array.isArray(aud) && aud.includes(audience);
      if (!payload || payload.iss !== issuer || !audOk
        || typeof payload.exp !== "number" || payload.exp <= seconds - skew
        || (payload.nbf !== undefined && (typeof payload.nbf !== "number" || payload.nbf > seconds + skew))
        || (payload.iat !== undefined && (typeof payload.iat !== "number" || payload.iat > seconds + skew))
        || (payload.type !== undefined && payload.type !== "app")
        || typeof payload.sub !== "string" || !payload.sub) {
        throw new HumanIdentityError("HUMAN_IDENTITY_INVALID", "claims rejected");
      }
      const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
      if (!email || !allowed.has(email)) {
        throw new HumanIdentityError("HUMAN_IDENTITY_NOT_AUTHORIZED", "approver not in TERRY_APPROVER_EMAILS");
      }
      return { method: "cloudflare-access", subject: payload.sub, email };
    },
  };
}

/** Builds the verifier from the environment. Fails closed on any unknown or incomplete setting. */
export function humanIdentityVerifierFromEnv(
  env: NodeJS.ProcessEnv,
  deps: { verifyJwt?: JwtVerifyFn } = {},
): HumanIdentityVerifier {
  const mode = (env.TERRY_APPROVAL_IDENTITY || "local-console").trim().toLowerCase();
  if (mode === "local-console") return createLocalConsoleVerifier();
  if (mode === "cloudflare-access") {
    if (!deps.verifyJwt) {
      return createUnavailableVerifier(mode, "no JWT signature verifier installed (jose pending approval)");
    }
    try {
      return createCloudflareAccessVerifier({
        teamDomain: env.TERRY_ACCESS_TEAM_DOMAIN || "",
        audience: env.TERRY_ACCESS_AUD || "",
        allowedEmails: (env.TERRY_APPROVER_EMAILS || "").split(","),
        verifyJwt: deps.verifyJwt,
      });
    } catch (error) {
      return createUnavailableVerifier(mode, error instanceof Error ? error.message : "invalid configuration");
    }
  }
  return createUnavailableVerifier(mode, "unknown TERRY_APPROVAL_IDENTITY mode");
}
