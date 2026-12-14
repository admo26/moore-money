import { and, eq, gte, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { accountBalanceSnapshots, accounts, categories, transactions } from "@/lib/db/schema";
import { INVESTMENT_ACCOUNT_TYPES, NON_SPEND_CATEGORY_NAMES } from "./constants";

export interface MonthlyCashflow {
  /** "2026-07" */
  month: string;
  income: number;
  expense: number;
}

/**
 * Money in vs money out per calendar month, for the last `months` months
 * (oldest first). Missing months are filled with zeros. Transfers and
 * Investments are excluded — money moving between your own accounts isn't
 * real income or spending, matching getCategorySpend's exclusion.
 */
export async function getMonthlyCashflow(months = 6): Promise<MonthlyCashflow[]> {
  const since = new Date();
  since.setMonth(since.getMonth() - (months - 1));
  since.setDate(1);
  since.setHours(0, 0, 0, 0);

  const rows = await db
    .select({
      month: sql<string>`to_char(date_trunc('month', ${transactions.date}), 'YYYY-MM')`,
      income: sql<string>`coalesce(sum(case when ${transactions.amount} > 0 then ${transactions.amount} else 0 end), 0)`,
      expense: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 then -${transactions.amount} else 0 end), 0)`,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        gte(transactions.date, since),
        or(isNull(categories.name), notInArray(categories.name, NON_SPEND_CATEGORY_NAMES))
      )
    )
    .groupBy(sql`date_trunc('month', ${transactions.date})`)
    .orderBy(sql`date_trunc('month', ${transactions.date})`);

  const byMonth = new Map(rows.map((r) => [r.month, r]));

  const result: MonthlyCashflow[] = [];
  const cursor = new Date(since);
  for (let i = 0; i < months; i++) {
    const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
    const row = byMonth.get(key);
    result.push({
      month: key,
      income: row ? Number(row.income) : 0,
      expense: row ? Number(row.expense) : 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  return result;
}

export interface CategorySpend {
  name: string;
  amount: number;
  /** Filter value for the Transactions page's categoryId param. */
  categoryFilter: string;
}

/**
 * Net spend by category over the last `days` days, every category with net
 * outflow (no top-N folding — the UI scrolls instead). Net (not gross
 * outflow) so a category with both money out and money back in doesn't
 * inflate to double the real amount. Transfers and Investments are excluded
 * outright (not just netted) — they're money moving, not being spent, and a
 * timing mismatch between two legs of a transfer could otherwise show a
 * net outflow for a period that isn't real spending.
 */
export async function getCategorySpend(days = 30): Promise<CategorySpend[]> {
  const since = new Date();
  since.setDate(since.getDate() - days);

  const rows = await db
    .select({
      categoryId: categories.id,
      categoryName: categories.name,
      amount: sql<string>`sum(-${transactions.amount})`,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        gte(transactions.date, since),
        or(isNull(categories.name), notInArray(categories.name, NON_SPEND_CATEGORY_NAMES))
      )
    )
    .groupBy(categories.id, categories.name)
    .having(sql`sum(-${transactions.amount}) > 0`)
    .orderBy(sql`sum(-${transactions.amount}) desc`);

  return rows.map((r) => ({
    name: r.categoryName ?? "Uncategorised",
    amount: Number(r.amount),
    categoryFilter: r.categoryId === null ? "uncategorised" : String(r.categoryId),
  }));
}

export interface CategoryTrendSeries {
  /** Filter value for the Transactions page's categoryId param. */
  categoryFilter: string;
  name: string;
  isFavourite: boolean;
  /** Oldest first, zero-filled for months with no activity. */
  points: { month: string; amount: number }[];
}

/**
 * Net amount per category per month, for the last `months` months —
 * one zero-filled series per category that had any activity in the
 * window. "Net" (not gross outflow) so money moving back into a category
 * doesn't inflate the trend; a positive value means net money out.
 */
export async function getCategoryTrends(months = 6): Promise<CategoryTrendSeries[]> {
  const since = new Date();
  since.setMonth(since.getMonth() - (months - 1));
  since.setDate(1);
  since.setHours(0, 0, 0, 0);

  const [rows, allCategories] = await Promise.all([
    db
      .select({
        categoryId: categories.id,
        categoryName: categories.name,
        month: sql<string>`to_char(date_trunc('month', ${transactions.date}), 'YYYY-MM')`,
        amount: sql<string>`sum(-${transactions.amount})`,
      })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(gte(transactions.date, since))
      .groupBy(categories.id, categories.name, sql`date_trunc('month', ${transactions.date})`),
    db.select({ id: categories.id, isFavourite: categories.isFavourite }).from(categories),
  ]);

  const favouriteByCategoryId = new Map(allCategories.map((c) => [c.id, c.isFavourite]));

  const monthKeys: string[] = [];
  const cursor = new Date(since);
  for (let i = 0; i < months; i++) {
    monthKeys.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`);
    cursor.setMonth(cursor.getMonth() + 1);
  }

  const byCategory = new Map<
    string,
    { name: string; isFavourite: boolean; amounts: Map<string, number> }
  >();
  for (const r of rows) {
    const key = r.categoryId === null ? "uncategorised" : String(r.categoryId);
    const name = r.categoryName ?? "Uncategorised";
    if (!byCategory.has(key)) {
      byCategory.set(key, {
        name,
        isFavourite: r.categoryId === null ? false : favouriteByCategoryId.get(r.categoryId) ?? false,
        amounts: new Map(),
      });
    }
    byCategory.get(key)!.amounts.set(r.month, Number(r.amount));
  }

  return [...byCategory.entries()]
    .map(([categoryFilter, { name, isFavourite, amounts }]) => ({
      categoryFilter,
      name,
      isFavourite,
      points: monthKeys.map((month) => ({ month, amount: amounts.get(month) ?? 0 })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface AccountSparkline {
  accountId: string;
  points: { date: string; balance: number }[];
  /** % change from the oldest to the newest point in the window, or null with fewer than 2 points. */
  changePct: number | null;
}

/** Per-account balance history for the last `days` days, for sparklines + % change on the accounts widget. */
export async function getAccountSparklines(days = 14): Promise<Map<string, AccountSparkline>> {
  const since = new Date();
  since.setDate(since.getDate() - (days - 1));
  const sinceKey = since.toISOString().slice(0, 10);

  const rows = await db
    .select({
      accountId: accountBalanceSnapshots.accountId,
      capturedOn: accountBalanceSnapshots.capturedOn,
      balance: accountBalanceSnapshots.balance,
    })
    .from(accountBalanceSnapshots)
    .innerJoin(accounts, eq(accountBalanceSnapshots.accountId, accounts.id))
    .where(
      and(
        gte(accountBalanceSnapshots.capturedOn, sinceKey),
        // Widget shows current accounts only; removed ones are inactive.
        eq(accounts.isActive, true)
      )
    )
    .orderBy(accountBalanceSnapshots.accountId, accountBalanceSnapshots.capturedOn);

  const byAccount = new Map<string, AccountSparkline>();
  for (const r of rows) {
    const entry = byAccount.get(r.accountId) ?? {
      accountId: r.accountId,
      points: [],
      changePct: null,
    };
    entry.points.push({ date: r.capturedOn, balance: Number(r.balance) });
    byAccount.set(r.accountId, entry);
  }

  for (const entry of byAccount.values()) {
    const { points } = entry;
    if (points.length < 2) continue;
    const first = points[0].balance;
    const last = points[points.length - 1].balance;
    entry.changePct = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : null;
  }

  return byAccount;
}

export interface NetPositionPoint {
  /** "2026-07-24" */
  date: string;
  netPosition: number;
}

/**
 * Sums balance snapshots into a daily trend, for whichever accounts pass
 * `includeAccount`. Sourced from `account_balance_snapshots` rather than
 * transaction balances, so it covers every account type — including
 * investment/KiwiSaver accounts with no transactions at all, and
 * connections (e.g. Amex) whose transactions don't carry a running balance.
 */
async function computeBalanceTrend(
  days: number,
  includeAccount: (type: string) => boolean
): Promise<NetPositionPoint[]> {
  const rows = await db
    .select({
      accountId: accountBalanceSnapshots.accountId,
      capturedOn: accountBalanceSnapshots.capturedOn,
      balance: accountBalanceSnapshots.balance,
      type: accounts.type,
      removedAt: accounts.removedAt,
    })
    .from(accountBalanceSnapshots)
    .innerJoin(accounts, eq(accountBalanceSnapshots.accountId, accounts.id))
    .orderBy(accountBalanceSnapshots.accountId, accountBalanceSnapshots.capturedOn);

  const byAccount = new Map<string, { date: string; balance: number }[]>();
  // Day an account was removed in Akahu, if it has been. Its balance
  // counts up to that day and drops out from then on, instead of the last
  // snapshot being carried forward forever.
  const removedOn = new Map<string, string>();
  for (const r of rows) {
    if (!includeAccount(r.type)) continue;
    if (r.removedAt) removedOn.set(r.accountId, r.removedAt.toISOString().slice(0, 10));
    const list = byAccount.get(r.accountId) ?? [];
    list.push({ date: r.capturedOn, balance: Number(r.balance) });
    byAccount.set(r.accountId, list);
  }

  const accountIds = [...byAccount.keys()];
  const pointer = new Map(accountIds.map((id) => [id, 0]));
  const latestBalance = new Map<string, number | null>(accountIds.map((id) => [id, null]));

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cursor = new Date(today);
  cursor.setDate(cursor.getDate() - (days - 1));

  const points: NetPositionPoint[] = [];

  for (let i = 0; i < days; i++) {
    const cursorKey = cursor.toISOString().slice(0, 10);

    for (const id of accountIds) {
      const list = byAccount.get(id)!;
      let idx = pointer.get(id)!;
      while (idx < list.length && list[idx].date <= cursorKey) {
        latestBalance.set(id, list[idx].balance);
        idx++;
      }
      pointer.set(id, idx);
    }

    let netPosition = 0;
    for (const id of accountIds) {
      const removed = removedOn.get(id);
      if (removed && cursorKey >= removed) continue;
      const bal = latestBalance.get(id);
      if (bal !== null && bal !== undefined) netPosition += bal;
    }

    points.push({ date: cursorKey, netPosition });
    cursor.setDate(cursor.getDate() + 1);
  }

  return points;
}

/**
 * Net cash (sum of every non-investment account's balance) for each of the
 * last `days` calendar days — bank accounts, loans, and credit cards, but
 * not KiwiSaver/managed-fund accounts. Those move very differently (no
 * day-to-day transactions, valued by unit price rather than cash in/out)
 * and would otherwise dominate a chart meant to track everyday cash
 * position.
 */
export async function getNetCashTrend(days = 180): Promise<NetPositionPoint[]> {
  return computeBalanceTrend(
    days,
    (type) => !INVESTMENT_ACCOUNT_TYPES.has(type.toUpperCase())
  );
}

export interface PeriodSummary {
  income: number;
  expense: number;
  /** % change vs. the preceding `days`-day period, or null if that period had zero income/expense. */
  incomeChangePct: number | null;
  expenseChangePct: number | null;
  netChangePct: number | null;
}

function changePct(current: number, previous: number): number | null {
  return previous !== 0 ? ((current - previous) / Math.abs(previous)) * 100 : null;
}

function sumIncomeExpense(from: Date, to?: Date) {
  const dateCondition = to
    ? and(gte(transactions.date, from), lt(transactions.date, to))
    : gte(transactions.date, from);

  return db
    .select({
      income: sql<string>`coalesce(sum(case when ${transactions.amount} > 0 then ${transactions.amount} else 0 end), 0)`,
      expense: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 then -${transactions.amount} else 0 end), 0)`,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(dateCondition, or(isNull(categories.name), notInArray(categories.name, NON_SPEND_CATEGORY_NAMES)))
    );
}

/**
 * Total money in/out over the last `days` days, plus % change vs. the
 * preceding period of the same length. Excludes Transfers and Investments,
 * matching getMonthlyCashflow/getCategorySpend.
 */
export async function getPeriodSummary(days = 30): Promise<PeriodSummary> {
  const since = new Date();
  since.setDate(since.getDate() - days);
  const previousSince = new Date(since);
  previousSince.setDate(previousSince.getDate() - days);

  const [[current], [previous]] = await Promise.all([
    sumIncomeExpense(since),
    sumIncomeExpense(previousSince, since),
  ]);

  const income = Number(current?.income ?? 0);
  const expense = Number(current?.expense ?? 0);
  const previousIncome = Number(previous?.income ?? 0);
  const previousExpense = Number(previous?.expense ?? 0);

  return {
    income,
    expense,
    incomeChangePct: changePct(income, previousIncome),
    expenseChangePct: changePct(expense, previousExpense),
    netChangePct: changePct(income - expense, previousIncome - previousExpense),
  };
}
