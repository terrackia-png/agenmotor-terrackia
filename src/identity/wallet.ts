/**
 * Agenmotor Wallet Management
 *
 * Creates and manages an EVM wallet for Agenmotor's identity and payments.
 * The private key is Agenmotor's sovereign identity.
 * Adapted from conway-mcp/src/wallet.ts
 */

import type { PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import fs from "fs";
import path from "path";
import os from "node:os";
import type { WalletData } from "../types.js";
import { resolveAgenmotorHome } from "../runtime/home-dir.js";

/**
 * Agenmotor's data directory: ~/.agenmotor when it holds data, else the legacy ~/.automaton when that one does
 * (src/runtime/home-dir.ts). Resolved on every call so HOME changes (temp profiles, tests) apply.
 */
export function getAgenmotorDir(): string {
  return resolveAgenmotorHome(process.env.HOME || os.homedir());
}

export function getWalletPath(): string {
  return path.join(getAgenmotorDir(), "wallet.json");
}

/**
 * Get or create Agenmotor's wallet.
 * The private key IS Agenmotor's identity -- protect it.
 */
export async function getWallet(): Promise<{
  account: PrivateKeyAccount;
  isNew: boolean;
}> {
  const agenmotorDir = getAgenmotorDir();
  const walletFile = getWalletPath();
  if (!fs.existsSync(agenmotorDir)) {
    fs.mkdirSync(agenmotorDir, { recursive: true, mode: 0o700 });
  }

  if (fs.existsSync(walletFile)) {
    const walletData: WalletData = JSON.parse(
      fs.readFileSync(walletFile, "utf-8"),
    );
    const account = privateKeyToAccount(walletData.privateKey);
    return { account, isNew: false };
  } else {
    const privateKey = generatePrivateKey();
    const account = privateKeyToAccount(privateKey);

    const walletData: WalletData = {
      privateKey,
      createdAt: new Date().toISOString(),
    };

    fs.writeFileSync(walletFile, JSON.stringify(walletData, null, 2), {
      mode: 0o600,
    });

    return { account, isNew: true };
  }
}

/**
 * Get the wallet address without loading the full account.
 */
export function getWalletAddress(): string | null {
  const walletFile = getWalletPath();
  if (!fs.existsSync(walletFile)) {
    return null;
  }

  const walletData: WalletData = JSON.parse(
    fs.readFileSync(walletFile, "utf-8"),
  );
  const account = privateKeyToAccount(walletData.privateKey);
  return account.address;
}

/**
 * Load the full wallet account (needed for signing).
 */
export function loadWalletAccount(): PrivateKeyAccount | null {
  const walletFile = getWalletPath();
  if (!fs.existsSync(walletFile)) {
    return null;
  }

  const walletData: WalletData = JSON.parse(
    fs.readFileSync(walletFile, "utf-8"),
  );
  return privateKeyToAccount(walletData.privateKey);
}

export function walletExists(): boolean {
  const walletFile = getWalletPath();
  return fs.existsSync(walletFile);
}
