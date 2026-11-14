/**
 * Agenmotor wallet and local identity storage.
 * Existing local identity files are migrated without overwriting newer data.
 */
import type { PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import fs from "fs";
import path from "path";
import { homedir } from "node:os";
import type { WalletData } from "../types.js";

const homeDir = process.env.HOME || homedir();
const AGENMOTOR_DIR = process.env.AGENMOTOR_HOME || path.join(homeDir, ".agenmotor");
const LEGACY_DATA_DIRS = [
  process.env.AUTOMATON_HOME,
  path.join(homeDir, ".automaton"),
  path.join("/root", ".automaton"),
].filter((value): value is string => !!value && path.resolve(value) !== path.resolve(AGENMOTOR_DIR));

function migrateLegacyIdentityFiles(): void {
  fs.mkdirSync(AGENMOTOR_DIR, { recursive: true, mode: 0o700 });
  const migrations: Array<[string, string[]]> = [
    ["wallet.json", ["wallet.json"]],
    ["agenmotor.json", ["agenmotor.json", "automaton.json"]],
  ];
  for (const [targetName, sourceNames] of migrations) {
    const target = path.join(AGENMOTOR_DIR, targetName);
    if (fs.existsSync(target)) continue;
    for (const legacyDir of LEGACY_DATA_DIRS) {
      const sourceName = sourceNames.find((name) => fs.existsSync(path.join(legacyDir, name)));
      if (!sourceName) continue;
      fs.copyFileSync(path.join(legacyDir, sourceName), target, fs.constants.COPYFILE_EXCL);
      try { fs.chmodSync(target, targetName === "wallet.json" ? 0o600 : 0o600); } catch { /* Windows ACLs apply. */ }
      break;
    }
  }
}

migrateLegacyIdentityFiles();
const WALLET_FILE = path.join(AGENMOTOR_DIR, "wallet.json");

export function getAutomatonDir(): string {
  return getAgenmotorDir();
}

export function getAgenmotorDir(): string {
  return AGENMOTOR_DIR;
}

/** @deprecated Use getAgenmotorDir; retained for existing integrations. */
export function getAutomatonDir(): string {
  return getAgenmotorDir();
}

export function getWalletPath(): string {
  return WALLET_FILE;
}

export async function getWallet(): Promise<{ account: PrivateKeyAccount; isNew: boolean }> {
  if (fs.existsSync(WALLET_FILE)) {
    const walletData: WalletData = JSON.parse(fs.readFileSync(WALLET_FILE, "utf-8"));
    return { account: privateKeyToAccount(walletData.privateKey), isNew: false };
  }
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const walletData: WalletData = { privateKey, createdAt: new Date().toISOString() };
  fs.writeFileSync(WALLET_FILE, JSON.stringify(walletData, null, 2), { mode: 0o600 });
  return { account, isNew: true };
}

export function getWalletAddress(): string | null {
  if (!fs.existsSync(WALLET_FILE)) return null;
  const walletData: WalletData = JSON.parse(fs.readFileSync(WALLET_FILE, "utf-8"));
  return privateKeyToAccount(walletData.privateKey).address;
}

export function loadWalletAccount(): PrivateKeyAccount | null {
  if (!fs.existsSync(WALLET_FILE)) return null;
  const walletData: WalletData = JSON.parse(fs.readFileSync(WALLET_FILE, "utf-8"));
  return privateKeyToAccount(walletData.privateKey);
}

export function walletExists(): boolean {
  return fs.existsSync(WALLET_FILE);
}

