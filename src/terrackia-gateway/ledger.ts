import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { LedgerEntry, Currency, GatewayError } from "./types.js";

export class WalletLedger {
  private readonly db: Database.Database;
  private readonly ownsDatabase: boolean;

  constructor(database?: Database.Database) {
    this.ownsDatabase = !database;
    if (database) this.db = database;
    else {
      const file = resolve(process.env.TERRACKIA_GATEWAY_DB || homedir() + "/.automaton/terrackia-gateway.sqlite");
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      this.db = new Database(file);
    }
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.pragma("busy_timeout = 5000");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS wallet_ledger_entries (" +
      "id TEXT PRIMARY KEY, account_id TEXT NOT NULL, order_id TEXT NOT NULL, " +
      "currency TEXT NOT NULL CHECK(currency IN ('ARS','USD')), " +
      "amount_minor INTEGER NOT NULL CHECK(amount_minor > 0), " +
      "kind TEXT NOT NULL CHECK(kind IN ('credit','debit','hold','release')), " +
      "source TEXT NOT NULL, created_at TEXT NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_wallet_ledger_account ON wallet_ledger_entries(account_id,currency,created_at,id);" +
      "CREATE TABLE IF NOT EXISTS wallet_balances (" +
      "account_id TEXT NOT NULL, currency TEXT NOT NULL CHECK(currency IN ('ARS','USD')), " +
      "balance_minor INTEGER NOT NULL DEFAULT 0 CHECK(balance_minor >= 0), " +
      "PRIMARY KEY(account_id,currency));"
    );
  }

  balance(accountId: string, currency: Currency): number {
    const row = this.db.prepare("SELECT balance_minor FROM wallet_balances WHERE account_id = ? AND currency = ?")
      .get(accountId, currency) as { balance_minor: number } | undefined;
    return row?.balance_minor ?? 0;
  }

  list(accountId: string): LedgerEntry[] {
    const rows = this.db.prepare(
      "SELECT id,account_id,order_id,currency,amount_minor,kind,source,created_at FROM wallet_ledger_entries WHERE account_id = ? ORDER BY rowid"
    ).all(accountId) as Array<Record<string, string | number>>;
    return rows.map((row) => ({
      id: String(row.id), accountId: String(row.account_id), orderId: String(row.order_id),
      currency: row.currency as Currency, amountMinor: Number(row.amount_minor),
      kind: row.kind as LedgerEntry["kind"], source: String(row.source), createdAt: String(row.created_at),
    }));
  }

  post(entry: LedgerEntry): void {
    if (!entry.id?.trim() || !entry.accountId?.trim() || !entry.orderId?.trim())
      throw new GatewayError("LEDGER_INPUT", "Ledger ID, account and order are required");
    if (!Number.isSafeInteger(entry.amountMinor) || entry.amountMinor <= 0)
      throw new GatewayError("LEDGER_AMOUNT", "Invalid ledger amount");
    if (entry.currency !== "ARS" && entry.currency !== "USD")
      throw new GatewayError("LEDGER_CURRENCY", "Unsupported ledger currency");

    const apply = this.db.transaction((item: LedgerEntry) => {
      const inserted = this.db.prepare(
        "INSERT OR IGNORE INTO wallet_ledger_entries " +
        "(id,account_id,order_id,currency,amount_minor,kind,source,created_at) " +
        "VALUES (@id,@accountId,@orderId,@currency,@amountMinor,@kind,@source,@createdAt)"
      ).run(item);
      if (inserted.changes === 0) return;

      const delta = item.kind === "credit" || item.kind === "release" ? item.amountMinor : -item.amountMinor;
      if (delta < 0) {
        const changed = this.db.prepare(
          "UPDATE wallet_balances SET balance_minor = balance_minor + ? " +
          "WHERE account_id = ? AND currency = ? AND balance_minor >= ?"
        ).run(delta, item.accountId, item.currency, -delta);
        if (changed.changes !== 1)
          throw new GatewayError("INSUFFICIENT_FUNDS", "Wallet balance cannot become negative", 409);
      } else {
        this.db.prepare(
          "INSERT INTO wallet_balances(account_id,currency,balance_minor) VALUES (?,?,?) " +
          "ON CONFLICT(account_id,currency) DO UPDATE SET balance_minor = balance_minor + excluded.balance_minor"
        ).run(item.accountId, item.currency, delta);
      }
    });
    apply.immediate(entry);
  }

  close(): void {
    if (this.ownsDatabase && this.db.open) this.db.close();
  }
}
