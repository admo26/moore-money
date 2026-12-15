"use client";

import { motion } from "motion/react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/hero/card";
import { formatMoney } from "@/lib/format";

/**
 * "Can the sea cover the house?" — a playful read on mortgage payoff.
 *
 * The house outline's height represents total loan balances outstanding
 * (mortgage and any other LOAN accounts; credit cards are deliberately not
 * in the roofline, since their balances churn monthly). The sea level is
 * everything that could theoretically clear those loans: non-retirement
 * asset accounts plus stock/crypto holdings, excluding the property
 * holding itself and KiwiSaver (locked away), minus credit card balances.
 * When the sea reaches the roofline, assets alone cover the loans.
 *
 * The house is a fixed height, so the fill is a proportion
 * (sea ÷ loans), not dollars-to-pixels: as the mortgage shrinks, the same
 * sea rises higher. Snapshot only — no history in v1.
 */
export function HouseVsAssetsCard({
  loansOutstanding,
  assetsExHouse,
  creditCardsOutstanding,
}: {
  /** Total LOAN balances owed, as a positive number. */
  loansOutstanding: number;
  /** Asset accounts (exc. KiwiSaver) + stock/crypto holdings, exc. property. */
  assetsExHouse: number;
  /** Total credit card balances owed, as a positive number. */
  creditCardsOutstanding: number;
}) {
  const seaLevel = assetsExHouse - creditCardsOutstanding;
  const mortgageFree = loansOutstanding <= 0;
  const covered = !mortgageFree && seaLevel >= loansOutstanding;
  const ratio = mortgageFree ? 0 : seaLevel / loansOutstanding;
  const percent = mortgageFree ? null : ratio * 100;
  const toGo = loansOutstanding - seaLevel;

  // SVG geometry: ground line to roof peak is the "house height" the sea
  // fills. The sea may overtop the peak slightly in the covered state.
  const groundY = 212;
  const peakY = 52;
  const houseHeight = groundY - peakY;
  const fillRatio = Math.min(Math.max(ratio, 0), 1.12);
  const seaY = groundY - fillRatio * houseHeight;
  const wavePath = [
    `M 16 ${seaY}`,
    `q 18 -7 36 0`,
    `t 36 0 t 36 0 t 36 0 t 36 0 t 36 0 t 36 0 t 36 0`,
    `L 304 ${groundY + 8}`,
    `L 16 ${groundY + 8}`,
    "Z",
  ].join(" ");

  const summary = mortgageFree
    ? `No loan balances outstanding. Sea level ${formatMoney(seaLevel)} from assets excluding the house and KiwiSaver, minus credit cards.`
    : `Sea level ${formatMoney(seaLevel)} against ${formatMoney(loansOutstanding)} in loans outstanding — ${percent?.toFixed(1)}% of the mortgage covered${covered ? ", mortgage covered" : `, ${formatMoney(toGo)} to go`}.`;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          House vs sea level
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <svg
            viewBox="0 0 320 232"
            role="img"
            aria-label={summary}
            className="mx-auto w-full max-w-sm shrink-0 sm:mx-0 sm:w-72"
          >
            <title>{summary}</title>
            {/* Sea, rising on load */}
            {fillRatio > 0 && (
              <motion.g
                initial={{ y: fillRatio * houseHeight }}
                animate={{ y: 0 }}
                transition={{ duration: 1.1, ease: "easeOut" }}
              >
                <path d={wavePath} fill="var(--chart-1)" opacity={0.35} />
                <path
                  d={wavePath.split(" L ")[0]}
                  fill="none"
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                />
              </motion.g>
            )}
            {/* House outline: roof peak = loans outstanding */}
            <g
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <path d={`M 78 118 L 160 ${peakY} L 242 118`} />
              <path d={`M 94 104 L 94 ${groundY} L 226 ${groundY} L 226 104`} />
              {/* Door and window */}
              <path d={`M 146 ${groundY} L 146 166 L 174 166 L 174 ${groundY}`} />
              <rect x={108} y={132} width={24} height={24} rx={2} />
              <path d="M 120 132 L 120 156 M 108 144 L 132 144" strokeWidth={1.5} />
            </g>
            {/* Ground */}
            <line
              x1={16}
              y1={groundY}
              x2={304}
              y2={groundY}
              stroke="var(--border)"
              strokeWidth={2}
            />
          </svg>

          <div className="min-w-0 space-y-2">
            {mortgageFree ? (
              <>
                <div className="text-2xl font-semibold text-positive">Mortgage-free</div>
                <p className="text-sm text-muted-foreground">
                  No loan balances outstanding — the sea has no house to cover.
                </p>
              </>
            ) : covered ? (
              <>
                <div className="text-2xl font-semibold text-positive">Mortgage covered</div>
                <p className="text-sm text-muted-foreground">
                  The sea has overtopped the roof: assets alone could clear the loans, with{" "}
                  {formatMoney(-toGo)} to spare.
                </p>
              </>
            ) : (
              <>
                <div className="text-2xl font-semibold">
                  {percent !== null && percent < 10
                    ? percent.toFixed(1)
                    : Math.round(percent ?? 0)}
                  % of the mortgage covered
                </div>
                <p className="text-sm text-muted-foreground">
                  {formatMoney(toGo)} to go until the sea reaches the roofline.
                </p>
              </>
            )}
            {/* Two separate sums, grouped so each visibly adds up:
                assets − cards = sea level, then sea vs roofline. The
                roofline is the target to beat, not part of the sea sum. */}
            <div className="space-y-3 text-sm">
              <dl className="space-y-1">
                <div className="flex justify-between gap-6">
                  <dt className="text-muted-foreground">
                    Assets (exc. house &amp; KiwiSaver)
                  </dt>
                  <dd className="font-medium tabular-nums">{formatMoney(assetsExHouse)}</dd>
                </div>
                <div className="flex justify-between gap-6">
                  <dt className="pl-4 text-muted-foreground">− Less credit cards</dt>
                  <dd className="font-medium tabular-nums">
                    −{formatMoney(creditCardsOutstanding)}
                  </dd>
                </div>
                <div className="flex justify-between gap-6 border-t pt-1">
                  <dt className="font-medium">= Sea level</dt>
                  <dd
                    className={`font-semibold tabular-nums ${seaLevel < 0 ? "text-negative" : "text-positive"}`}
                  >
                    {formatMoney(seaLevel)}
                  </dd>
                </div>
              </dl>
              {!mortgageFree && (
                <dl className="space-y-1">
                  {/* Order flips so the subtraction always reads top-down:
                      roofline − sea = still to go, or sea − roofline =
                      surplus once covered. */}
                  <div className="flex justify-between gap-6">
                    <dt className="text-muted-foreground">
                      {covered ? "Sea level" : "Roofline to beat (loans)"}
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {formatMoney(covered ? seaLevel : loansOutstanding)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-6">
                    <dt className="pl-4 text-muted-foreground">
                      {covered ? "− Roofline (loans)" : "− Sea level"}
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {formatMoney(covered ? -loansOutstanding : -seaLevel)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-6 border-t pt-1">
                    <dt className="font-medium">
                      {covered ? "= Surplus above the roof" : "= Still to go"}
                    </dt>
                    <dd
                      className={`font-semibold tabular-nums ${covered ? "text-positive" : ""}`}
                    >
                      {formatMoney(covered ? -toGo : toGo)}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
