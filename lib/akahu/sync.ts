import { and, desc, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { accountBalanceSnapshots, accounts, syncRuns, transactions } from "@/lib/db/schema";
import { categorizeUncategorized } from "@/lib/categorization";
import { getAccounts, getTransactions, refreshAll } from "./client";
import type { AkahuAccount, AkahuTransaction } from "./types";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Give Akahu's async refresh a moment to land before we read the data it triggers. */
const REFRESH_SETTLE_MS = 8000;

/**
 * Re-pull this many days behind the last high-water mark so delayed or
 * backdated bank postings with timestamps earlier than the latest seen
 * transaction aren't permanently skipped (Akahu's `start` is exclusive,
 * and transaction upserts are idempotent).
 */
const SYNC_LOOKBACK_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toNumericString(n: number | undefined | null): string | null {
  return n === undefined || n === null ? null : n.toString();
}

function accountRow(a: AkahuAccount) {
  return {
    id: a._id,
    name: a.name,
    type: a.type,
    connectionName: a.connection.name,
    logo: a.connection.logo ?? null,
    currency: a.balance?.currency ?? "NZD",
    currentBalance: toNumericString(a.balance?.current),
    availableBalance: toNumericString(a.balance?.available),
    lastRefreshed: a.refreshed?.balance ? new Date(a.refreshed.balance) : null,
    isActive: true,
    removedAt: null,
    raw: a,
    updatedAt: new Date(),
  };
}

function transactionRow(t: AkahuTransaction) {
  return {
    id: t._id,
    accountId: t._account,
    date: new Date(t.date),
    amount: t.amount.toString(),
    description: t.description,
    merchantName: t.merchant?.name ?? null,
    type: t.type ?? null,
    balance: toNumericString(t.balance),
    akahuCategory: t.category ?? null,
    raw: t,
    updatedAt: new Date(),
  };
}

/** The last successful sync's high-water mark, if any. */
async function getLastHighWaterMark(): Promise<Date | undefined> {
  const [lastSuccess] = await db
    .select({ highWaterMark: syncRuns.highWaterMark })
    .from(syncRuns)
    .where(eq(syncRuns.status, "success"))
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);

  return lastSuccess?.highWaterMark ?? undefined;
}

export interface SyncResult {
  accountsUpserted: number;
  transactionsUpserted: number;
}

/**
 * Pulls accounts + transactions from Akahu and upserts them. Safe to call
 * repeatedly (accounts/transactions are keyed on Akahu's own `_id`, so
 * re-syncing an overlapping window never duplicates rows).
 */
export async function runSync(): Promise<SyncResult> {
  const startedAt = new Date();
  const [run] = await db
    .insert(syncRuns)
    .values({ startedAt, status: "running" })
    .returning({ id: syncRuns.id });

  try {
    const since = await getLastHighWaterMark();

    // Best-effort: ask Akahu to pull fresh data from the bank before we read
    // it. Personal apps throttle this to ~hourly, so a 429 here is normal
    // and just means the last refresh is still recent — not a sync failure.
    try {
      await refreshAll();
      await sleep(REFRESH_SETTLE_MS);
    } catch (err) {
      console.error("Akahu refresh trigger failed", err);
    }

    const akahuAccounts = await getAccounts();
    if (akahuAccounts.length > 0) {
      await db
        .insert(accounts)
        .values(akahuAccounts.map(accountRow))
        .onConflictDoUpdate({
          target: accounts.id,
          set: {
            name: sql`excluded.name`,
            type: sql`excluded.type`,
            connectionName: sql`excluded.connection_name`,
            logo: sql`excluded.logo`,
            currency: sql`excluded.currency`,
            currentBalance: sql`excluded.current_balance`,
            availableBalance: sql`excluded.available_balance`,
            lastRefreshed: sql`excluded.last_refreshed`,
            // Returning from Akahu means the account is connected again,
            // so reactivate it if a previous sync had marked it removed.
            isActive: sql`excluded.is_active`,
            removedAt: sql`excluded.removed_at`,
            raw: sql`excluded.raw`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }

    // Accounts Akahu no longer returns were removed/disconnected there.
    // Mark them inactive so they drop out of the dashboard, net worth and
    // MCP account list, while keeping their transactions/snapshots for
    // history. Guarded: only when Akahu returned at least one account, so
    // an empty/failed response can never hide everything (a throw above
    // skips this entirely). Only Akahu-sourced rows are touched — those
    // carry the raw Akahu payload — so any future manual/imported account
    // is never deactivated here. removedAt is set only on the transition
    // (isActive is still true), not bumped on every later sync.
    if (akahuAccounts.length > 0) {
      await db
        .update(accounts)
        .set({ isActive: false, removedAt: startedAt, updatedAt: startedAt })
        .where(
          and(
            eq(accounts.isActive, true),
            isNotNull(accounts.raw),
            notInArray(
              accounts.id,
              akahuAccounts.map((a) => a._id)
            )
          )
        );
    }

    // One balance snapshot per account per day, for every account type —
    // including investment/KiwiSaver accounts that have no transaction
    // history at all, and Amex-style connections whose transactions don't
    // carry a running balance. This is what the net-worth trend is built on.
    const snapshotRows = akahuAccounts
      .filter((a) => a.balance?.current != null)
      .map((a) => ({
        accountId: a._id,
        capturedOn: startedAt.toISOString().slice(0, 10),
        balance: toNumericString(a.balance!.current)!,
      }));

    if (snapshotRows.length > 0) {
      await db
        .insert(accountBalanceSnapshots)
        .values(snapshotRows)
        .onConflictDoUpdate({
          target: [accountBalanceSnapshots.accountId, accountBalanceSnapshots.capturedOn],
          set: { balance: sql`excluded.balance` },
        });
    }

    const start = since
      ? new Date(since.getTime() - SYNC_LOOKBACK_DAYS * MS_PER_DAY)
      : undefined;
    const akahuTransactions = await getTransactions({ start });
    if (akahuTransactions.length > 0) {
      // Batch to stay well under any single-statement parameter limits.
      const BATCH_SIZE = 500;
      for (let i = 0; i < akahuTransactions.length; i += BATCH_SIZE) {
        const batch = akahuTransactions.slice(i, i + BATCH_SIZE).map(transactionRow);
        await db
          .insert(transactions)
          .values(batch)
          .onConflictDoUpdate({
            target: transactions.id,
            set: {
              accountId: sql`excluded.account_id`,
              date: sql`excluded.date`,
              amount: sql`excluded.amount`,
              description: sql`excluded.description`,
              merchantName: sql`excluded.merchant_name`,
              type: sql`excluded.type`,
              balance: sql`excluded.balance`,
              akahuCategory: sql`excluded.akahu_category`,
              raw: sql`excluded.raw`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
    }

    const newHighWaterMark = akahuTransactions.reduce<Date | undefined>(
      (latest, t) => {
        const d = new Date(t.date);
        return !latest || d > latest ? d : latest;
      },
      since
    );

    await db
      .update(syncRuns)
      .set({
        finishedAt: new Date(),
        status: "success",
        transactionsIngested: akahuTransactions.length,
        highWaterMark: newHighWaterMark,
      })
      .where(eq(syncRuns.id, run.id));

    // Categorisation is a best-effort layer on top of the sync — a failure
    // here (e.g. AI Gateway hiccup) shouldn't mark the sync itself as
    // failed, since the actual data pull already succeeded.
    try {
      await categorizeUncategorized();
    } catch (err) {
      console.error("Categorisation failed", err);
    }

    return {
      accountsUpserted: akahuAccounts.length,
      transactionsUpserted: akahuTransactions.length,
    };
  } catch (err) {
    await db
      .update(syncRuns)
      .set({
        finishedAt: new Date(),
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      })
      .where(eq(syncRuns.id, run.id));
    throw err;
  }
}
