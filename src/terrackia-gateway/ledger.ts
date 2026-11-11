import { LedgerEntry, Currency, GatewayError } from "./types.js";
export class WalletLedger {
  private entries: LedgerEntry[] = [];
  private balances = new Map<string, Map<Currency, number>>();
  private idempotency = new Set<string>();
  balance(accountId: string, currency: Currency): number { return this.balances.get(accountId)?.get(currency) ?? 0; }
  list(accountId: string): LedgerEntry[] { return this.entries.filter(e=>e.accountId===accountId); }
  post(entry: LedgerEntry): void {
    const key = entry.id;
    if (this.idempotency.has(key)) return;
    if (!Number.isSafeInteger(entry.amountMinor) || entry.amountMinor <= 0) throw new GatewayError("LEDGER_AMOUNT","Invalid ledger amount");
    const map = this.balances.get(entry.accountId) ?? new Map<Currency,number>();
    const current = map.get(entry.currency) ?? 0;
    const delta = entry.kind === "credit" || entry.kind === "release" ? entry.amountMinor : -entry.amountMinor;
    if (current + delta < 0) throw new GatewayError("INSUFFICIENT_FUNDS","Wallet balance cannot become negative",409);
    map.set(entry.currency,current+delta); this.balances.set(entry.accountId,map);
    this.entries.push(entry); this.idempotency.add(key);
  }
}
