#!/usr/bin/env node
/**
 * Shadow-mode bake-off: Jev (TypeSafe decision model) vs manual labels.
 *
 * Read-only. This script:
 *   1. Samples manually-categorised transactions from the DB (SELECT only).
 *   2. Scrubs identifiers before anything leaves the machine: no ids,
 *      account ids, dates or names are sent; amounts are bucketed; digit
 *      strings (account/card/reference numbers), emails and URLs are
 *      stripped from descriptions and merchant names.
 *   3. Asks Jev one Choice question (which category?) plus a companion
 *      Noul (does any category genuinely fit?) per transaction, via the
 *      Vercel AI Gateway TypeSafe-compatible endpoint.
 *   4. Reports accuracy vs the manual labels, coverage/precision at
 *      probability thresholds, calibration, confusion pairs, latency and
 *      estimated cost. Writes jev-bakeoff-results.{json,md} locally.
 *
 * It never writes to the DB and never changes any categorisation.
 * See scripts/README.md for how to run it.
 */
import { writeFile } from "node:fs/promises";
import { config } from "dotenv";
import postgres from "postgres";

// Next.js / drizzle-kit convention in this repo: secrets live in .env.local.
config({ path: ".env.local" });
config(); // fall back to .env for anything not set above

const ENDPOINT =
  process.env.JEV_ENDPOINT ??
  "https://ai-gateway.vercel.sh/typesafe/v1/systemone";
// Pinned LTS model so thresholds tuned here stay meaningful. Override with
// JEV_MODEL=typesafe-ai/jev to float on the latest.
const MODEL = process.env.JEV_MODEL ?? "typesafe-ai/jev-1.16.0";
// US$ per million input tokens (output is free). jev-1.16.0 is half price
// through 31 Dec 2026; override with JEV_PRICE_PER_MTOK if that changes.
const PRICE_PER_MTOK = Number(process.env.JEV_PRICE_PER_MTOK ?? 0.021);
const THRESHOLDS = [0.7, 0.8, 0.9];

// ---------------------------------------------------------------------------
// Scrubbing (unit-testable; exercised by --self-test with synthetic data)
// ---------------------------------------------------------------------------

/**
 * Strip anything identifier-like from free text before it is sent out:
 * emails, URLs, and any run of 4+ digits (with optional spaces/dashes,
 * which is how NZ account numbers and card numbers appear in bank
 * descriptions). Short digit runs (e.g. "2degrees", "Pak n Save 4") are
 * kept — they are usually part of a merchant name, not an identifier.
 */
export function scrubText(text) {
  if (!text) return "";
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b\d[\d -]{2,}\d\b/g, (m) =>
      m.replace(/\D/g, "").length >= 4 ? "[number]" : m
    )
    .replace(/\b\d{4,}\b/g, "[number]")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sign + rough size only; the exact amount never leaves the machine. */
export function bucketAmount(amount) {
  const n = Number(amount);
  const abs = Math.abs(n);
  const size =
    abs < 10 ? "under $10"
    : abs < 50 ? "$10-$50"
    : abs < 100 ? "$50-$100"
    : abs < 250 ? "$100-$250"
    : abs < 1000 ? "$250-$1000"
    : "over $1000";
  return `${n < 0 ? "money out" : "money in"}, ${size}`;
}

/** The exact state object sent to Jev for one transaction. */
export function buildState(tx) {
  return {
    description: scrubText(tx.description),
    merchant: scrubText(tx.merchantName ?? ""),
    amount: bucketAmount(tx.amount),
  };
}

// ---------------------------------------------------------------------------
// Jev call
// ---------------------------------------------------------------------------

function buildQuestions(categoryNames) {
  const criteria = Object.fromEntries(
    categoryNames.map((name) => [
      name,
      `Household bank transactions that belong in the "${name}" category`,
    ])
  );
  return {
    category: {
      type: "choice",
      instructions:
        "Which one of these categories does this household bank transaction " +
        "belong in? Negative amounts are money out (spending); positive " +
        "amounts are money in. The amount given is a rough size bucket.",
      criteria,
    },
    any_category_fits: {
      type: "noul",
      instructions:
        "Does at least one of these categories genuinely fit this " +
        `transaction: ${categoryNames.join(", ")}?`,
      criteria: {
        true: "One of the listed categories is a clear, correct fit",
        false: "No listed category fits, or the transaction is too ambiguous to tell",
      },
    },
  };
}

async function askJev(state, questions, apiKey) {
  const started = performance.now();
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model: MODEL, state, questions }),
      });
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`Jev HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      if (!res.ok) {
        throw new Error(`Jev HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      }
      const body = await res.json();
      return { body, latencyMs: performance.now() - started };
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

export function summarise(rows) {
  // rows: { label, predicted, topProb, noul, correct, latencyMs, inputTokens }
  const n = rows.length;
  const correct = rows.filter((r) => r.correct).length;
  const atThreshold = THRESHOLDS.map((t) => {
    const applied = rows.filter((r) => r.topProb >= t && r.noul >= t);
    const appliedCorrect = applied.filter((r) => r.correct).length;
    return {
      threshold: t,
      applied: applied.length,
      coverage: n ? applied.length / n : 0,
      precision: applied.length ? appliedCorrect / applied.length : null,
    };
  });
  // Calibration of the top choice probability, in deciles.
  const calibration = [];
  for (let lo = 0; lo < 1; lo += 0.1) {
    const bin = rows.filter((r) => r.topProb >= lo && r.topProb < lo + 0.1 + 1e-9);
    if (bin.length === 0) continue;
    calibration.push({
      bin: `${lo.toFixed(1)}-${(lo + 0.1).toFixed(1)}`,
      count: bin.length,
      meanProb: bin.reduce((s, r) => s + r.topProb, 0) / bin.length,
      accuracy: bin.filter((r) => r.correct).length / bin.length,
    });
  }
  const confusion = new Map();
  const perCategory = new Map();
  for (const r of rows) {
    const c = perCategory.get(r.label) ?? { total: 0, correct: 0 };
    c.total += 1;
    if (r.correct) c.correct += 1;
    perCategory.set(r.label, c);
    if (!r.correct) {
      const key = `${r.label} -> ${r.predicted}`;
      confusion.set(key, (confusion.get(key) ?? 0) + 1);
    }
  }
  const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const inputTokens = rows.reduce((s, r) => s + (r.inputTokens ?? 0), 0);
  return {
    n,
    accuracy: n ? correct / n : 0,
    atThreshold,
    calibration,
    perCategory: [...perCategory.entries()]
      .map(([category, c]) => ({ category, ...c, accuracy: c.correct / c.total }))
      .sort((a, b) => a.accuracy - b.accuracy),
    topConfusions: [...confusion.entries()]
      .map(([pair, count]) => ({ pair, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15),
    latencyMs: {
      median: latencies[Math.floor(latencies.length / 2)] ?? null,
      p95: latencies[Math.floor(latencies.length * 0.95)] ?? null,
    },
    inputTokens,
    estimatedCostUsd: (inputTokens / 1_000_000) * PRICE_PER_MTOK,
  };
}

function renderMarkdown(summary, meta) {
  const pct = (x) => (x == null ? "n/a" : `${(x * 100).toFixed(1)}%`);
  const lines = [
    `# Jev bake-off results`,
    ``,
    `- Model: ${meta.model} via ${meta.endpoint}`,
    `- Transactions: ${summary.n} manually-labelled, sampled ${meta.sampledAt}`,
    `- Overall top-1 accuracy vs manual labels: **${pct(summary.accuracy)}**`,
    `- Latency median ${Math.round(summary.latencyMs.median)}ms, p95 ${Math.round(summary.latencyMs.p95)}ms`,
    `- Input tokens ${summary.inputTokens}, estimated cost US$${summary.estimatedCostUsd.toFixed(4)}`,
    ``,
    `## Coverage / precision if auto-applying above a threshold`,
    ``,
    `Applied = top choice probability AND companion noul both >= threshold.`,
    ``,
    `| Threshold | Applied | Coverage | Precision |`,
    `|---|---|---|---|`,
    ...summary.atThreshold.map(
      (t) => `| ${t.threshold} | ${t.applied} | ${pct(t.coverage)} | ${pct(t.precision)} |`
    ),
    ``,
    `## Calibration (top choice probability)`,
    ``,
    `| Probability bin | Count | Mean prob | Actual accuracy |`,
    `|---|---|---|---|`,
    ...summary.calibration.map(
      (c) => `| ${c.bin} | ${c.count} | ${c.meanProb.toFixed(2)} | ${pct(c.accuracy)} |`
    ),
    ``,
    `## Per-category accuracy (worst first)`,
    ``,
    `| Category | Total | Correct | Accuracy |`,
    `|---|---|---|---|`,
    ...summary.perCategory.map(
      (c) => `| ${c.category} | ${c.total} | ${c.correct} | ${pct(c.accuracy)} |`
    ),
    ``,
    `## Top confusions (manual label -> Jev pick)`,
    ``,
    ...summary.topConfusions.map((c) => `- ${c.pair}: ${c.count}`),
    ``,
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Self-test (synthetic data only; no DB, no network)
// ---------------------------------------------------------------------------

function selfTest() {
  const cases = [
    ["TRANSFER TO 00-0000-0000000-00 SAVINGS", "TRANSFER TO [number] SAVINGS"],
    ["CARD 4111 1111 1111 1111 PAYMENT", "CARD [number] PAYMENT"],
    ["REF 987654321", "REF [number]"],
    ["2degrees Mobile", "2degrees Mobile"],
    ["PAK N SAVE 4", "PAK N SAVE 4"],
    ["email me at a@b.co.nz or https://example.com/x", "email me at [email] or [url]"],
    ["", ""],
    [null, ""],
  ];
  for (const [input, expected] of cases) {
    const got = scrubText(input);
    if (got !== expected) {
      throw new Error(`scrubText(${JSON.stringify(input)}) = ${JSON.stringify(got)}, want ${JSON.stringify(expected)}`);
    }
  }
  if (bucketAmount("-42.50") !== "money out, $10-$50") throw new Error("bucketAmount out");
  if (bucketAmount("2500") !== "money in, over $1000") throw new Error("bucketAmount in");
  const state = buildState({
    description: "PAYMENT 00-0000-0000000-00",
    merchantName: "Countdown 12345",
    amount: "-87.20",
  });
  if (JSON.stringify(state).includes("0000000")) throw new Error("account number leaked into state");
  const s = summarise([
    { label: "Groceries", predicted: "Groceries", topProb: 0.95, noul: 0.99, correct: true, latencyMs: 100, inputTokens: 400 },
    { label: "Groceries", predicted: "Dining", topProb: 0.6, noul: 0.7, correct: false, latencyMs: 200, inputTokens: 400 },
  ]);
  if (s.accuracy !== 0.5) throw new Error("summarise accuracy");
  if (s.atThreshold.find((t) => t.threshold === 0.9).applied !== 1) {
    throw new Error("summarise threshold");
  }
  console.log("self-test passed");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) return selfTest();
  const dryRun = args.includes("--dry-run");
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const target = limitArg ? Number(limitArg.split("=")[1]) : 400;

  const apiKey = process.env.AI_GATEWAY_API_KEY;
  if (!dryRun && !apiKey) {
    throw new Error("AI_GATEWAY_API_KEY is not set (expected in .env.local).");
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set (expected in .env.local).");

  const sql = postgres(connectionString, { prepare: false, max: 1 });
  try {
    const categories = await sql`select name from categories order by name`;
    const categoryNames = categories.map((c) => c.name);
    if (categoryNames.length === 0) throw new Error("No categories found.");

    // Stratified sample: roughly equal numbers per category, so a big
    // category (Groceries) doesn't drown out the rest. Manual labels only —
    // they are the ground truth. SELECT only; nothing is written back.
    const perCategory = Math.max(1, Math.ceil(target / categoryNames.length));
    const sampled = [];
    for (const name of categoryNames) {
      const rows = await sql`
        select t.description, t.merchant_name as "merchantName", t.amount
        from transactions t
        join categories c on c.id = t.category_id
        where t.category_source = 'manual' and c.name = ${name}
        order by random()
        limit ${perCategory}`;
      for (const r of rows) sampled.push({ ...r, label: name });
    }
    // Shuffle so category order doesn't leak into request timing.
    sampled.sort(() => Math.random() - 0.5);
    const dataset = sampled.slice(0, target);
    console.log(
      `Sampled ${dataset.length} manually-labelled transactions across ` +
        `${new Set(dataset.map((d) => d.label)).size} categories.`
    );
    if (dataset.length === 0) {
      throw new Error("No manually-categorised transactions found to sample.");
    }

    if (dryRun) {
      console.log("Dry run — nothing sent. Example scrubbed state:");
      console.log(JSON.stringify(buildState(dataset[0]), null, 2));
      return;
    }

    const questions = buildQuestions(categoryNames);
    const rows = [];
    const CONCURRENCY = 8;
    let done = 0;
    async function worker(queue) {
      for (const tx of queue) {
        const { body, latencyMs } = await askJev(buildState(tx), questions, apiKey);
        const choice = body.answers?.category;
        const noul = body.answers?.any_category_fits?.noul;
        if (!choice || typeof noul !== "number") {
          throw new Error(`Unexpected Jev response shape: ${JSON.stringify(body).slice(0, 300)}`);
        }
        rows.push({
          label: tx.label,
          predicted: choice.choice,
          topProb: choice.probabilities?.[choice.choice] ?? choice.confidence ?? 0,
          confidence: choice.confidence ?? null,
          noul,
          correct: choice.choice === tx.label,
          latencyMs,
          inputTokens: body.usage?.input_tokens ?? null,
          model: body.model ?? MODEL,
        });
        done += 1;
        if (done % 50 === 0) console.log(`  ${done}/${dataset.length}`);
      }
    }
    const queues = Array.from({ length: CONCURRENCY }, () => []);
    dataset.forEach((tx, i) => queues[i % CONCURRENCY].push(tx));
    await Promise.all(queues.map(worker));

    const summary = summarise(rows);
    const meta = {
      model: rows[0]?.model ?? MODEL,
      endpoint: ENDPOINT,
      sampledAt: new Date().toISOString(),
    };
    const markdown = renderMarkdown(summary, meta);
    await writeFile("jev-bakeoff-results.json", JSON.stringify({ meta, summary, rows }, null, 2));
    await writeFile("jev-bakeoff-results.md", markdown);
    console.log("\n" + markdown);
    console.log("Wrote jev-bakeoff-results.json and jev-bakeoff-results.md (gitignored).");
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
