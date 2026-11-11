/**
 * Agenmotor wallet and local identity storage.
 * Existing ~/.automaton data is retained and reused when present.
 */
import type { PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import fs from "fs";
import path from "path";
import { homedir } from "node:os";
import type { WalletData } from "../types.js";

const homeDir = process.env.HOME || homedir();
const primaryAgenmotorDir = path.join(homeDir, ".agenmotor");
const legacyAutomatonDir = path.join(homeDir, ".automaton");
const legacyRootDir = path.join("/root", ".automaton");
const hasExistingIdentity = (dir: string) =>
  fs.existsSync(path.join(dir, "automaton.json")) ||
  fs.existsSync(path.join(dir, "agenmotor.json")) ||
  fs.existsSync(path.join(dir, "wallet.json"));

/** New installations use ~/.agenmotor; legacy paths remain readable. */
const AGENMOTOR_DIR =
  process.env.AGENMOTOR_HOME ||
  process.env.AUTOMATON_HOME ||
  (hasExistingIdentity(primaryAgenmotorDir)
    ? primaryAgenmotorDir
    : hasExistingIdentity(legacyAutomatonDir)
      ? legacyAutomatonDir
      : hasExistingIdentity(legacyRootDir)
        ? legacyRootDir
        : primaryAgenmotorDir);
const WALLET_FILE = path.join(AGENMOTOR_DIR, "wallet.json");

export function getAgenmotorDir(): string {
  return AGENMOTOR_DIR;
}

/** @deprecated Use getAgenmotorDir; retained for source compatibility. */
export function getAutomatonDir(): string {
  return getAgenmotorDir();
}

export function getWalletPath(): string {
  return WALLET_FILE;
}

export async function getWallet(): Promise<{ account: PrivateKeyAccount; isNew: boolean }> {
  if (!fs.existsSync(AGENMOTOR_DIR)) {
    fs.mkdirSync(AGENMOTOR_DIR, { recursive: true, mode: 0o700 });
  }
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
