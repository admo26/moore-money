"use client";

import { useId } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/hero/card";
import { formatMoney } from "@/lib/format";

/**
 * A playful read on mortgage payoff: the house fills with warm light as
 * net assets approach the loans outstanding.
 *
 * The house outline's height represents total loan balances outstanding
 * (mortgage and any other LOAN accounts; credit cards are deliberately not
 * in the roofline, since their balances churn monthly). The light level is
 * everything that could theoretically clear those loans: non-retirement
 * asset accounts plus stock/crypto holdings, excluding the property
 * holding itself and KiwiSaver (locked away), minus credit card balances.
 * Fully lit (roof included) means assets alone cover the loans.
 *
 * The house is a fixed height, so the fill is a proportion
 * (net assets ÷ loans), not dollars-to-pixels: as the mortgage shrinks,
 * the same assets light more of the house. Snapshot only — no history in v1.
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
  const netAssets = assetsExHouse - creditCardsOutstanding;
  const mortgageFree = loansOutstanding <= 0;
  const covered = !mortgageFree && netAssets >= loansOutstanding;
  const ratio = mortgageFree ? 0 : netAssets / loansOutstanding;
  const percent = mortgageFree ? null : ratio * 100;
  const toGo = loansOutstanding - netAssets;

  // SVG geometry: ground line to roof peak is the "house height" the
  // light fills, clipped inside the house silhouette (walls + roof).
  const groundY = 212;
  const peakY = 52;
  const houseHeight = groundY - peakY;
  const fillRatio = mortgageFree ? 1 : Math.min(Math.max(ratio, 0), 1);
  const fillHeight = fillRatio * houseHeight;
  const fullyLit = mortgageFree || covered;
  // Window centre sits at y=144; it glows once the light reaches it.
  const windowLit = fillRatio >= (groundY - 144) / houseHeight;
  const silhouette = `M 94 ${groundY} L 94 105 L 160 ${peakY} L 226 105 L 226 ${groundY} Z`;
  const reduceMotion = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const clipId = `house-clip-${uid}`;
  const gradientId = `house-light-${uid}`;

  const summary = mortgageFree
    ? `No loans outstanding. Net assets ${formatMoney(netAssets)}.`
    : `Net assets ${formatMoney(netAssets)}, loans ${formatMoney(loansOutstanding)}, ${percent?.toFixed(1)}% covered.`;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          Assets vs loans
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
            <defs>
              <clipPath id={clipId}>
                <path d={silhouette} />
              </clipPath>
              <linearGradient id={gradientId} x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="var(--chart-4)" stopOpacity={0.55} />
                <stop offset="100%" stopColor="#fbbf24" stopOpacity={0.35} />
              </linearGradient>
            </defs>
            {/* Soft halo once fully lit */}
            {fullyLit && (
              <path
                d={silhouette}
                fill="var(--chart-4)"
                opacity={0.22}
                style={{ filter: "blur(14px)" }}
              />
            )}
            {/* Warm light rising inside the house */}
            {fillRatio > 0 && (
              <g clipPath={`url(#${clipId})`}>
                <motion.rect
                  x={94}
                  width={132}
                  fill={`url(#${gradientId})`}
                  initial={{ y: groundY, height: 0 }}
                  animate={{ y: groundY - fillHeight, height: fillHeight }}
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { duration: 1.1, ease: "easeOut" }
                  }
                />
              </g>
            )}
            {/* Short rays around the roof when fully lit */}
            {fullyLit && (
              <g
                stroke="var(--chart-4)"
                strokeWidth={2.5}
                strokeLinecap="round"
                opacity={0.65}
              >
                <path d="M 160 22 L 160 36" />
                <path d="M 96 44 L 104 56" />
                <path d="M 224 44 L 216 56" />
                <path d="M 58 92 L 72 98" />
                <path d="M 262 92 L 248 98" />
              </g>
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
              {/* Door and window; window glows when the light reaches it */}
              <path d={`M 146 ${groundY} L 146 166 L 174 166 L 174 ${groundY}`} />
              <rect
                x={108}
                y={132}
                width={24}
                height={24}
                rx={2}
                fill={windowLit ? "var(--chart-4)" : "none"}
                fillOpacity={windowLit ? 0.8 : undefined}
              />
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
              </>
            ) : covered ? (
              <>
                <div className="text-2xl font-semibold text-positive">Mortgage covered</div>
              </>
            ) : (
              <>
                <div className="text-2xl font-semibold">
                  {percent !== null && percent < 10
                    ? percent.toFixed(1)
                    : Math.round(percent ?? 0)}
                  % covered
                </div>
              </>
            )}
            {/* Two separate sums, grouped so each visibly adds up:
                assets − cards = net assets, then net assets vs loans.
                Loans are the target to beat, not part of the first sum. */}
            <div className="space-y-3 text-sm">
              <dl className="space-y-1">
                <div className="flex justify-between gap-6">
                  <dt className="text-muted-foreground">
                    Assets (exc. house &amp; KiwiSaver)
                  </dt>
                  <dd className="font-medium tabular-nums">{formatMoney(assetsExHouse)}</dd>
                </div>
                <div className="flex justify-between gap-6">
                  <dt className="pl-4 text-muted-foreground">− Credit cards</dt>
                  <dd className="font-medium tabular-nums">
                    −{formatMoney(creditCardsOutstanding)}
                  </dd>
                </div>
                <div className="flex justify-between gap-6 border-t pt-1">
                  <dt className="font-medium">= Net assets</dt>
                  <dd
                    className={`font-semibold tabular-nums ${netAssets < 0 ? "text-negative" : "text-positive"}`}
                  >
                    {formatMoney(netAssets)}
                  </dd>
                </div>
              </dl>
              {!mortgageFree && (
                <dl className="space-y-1">
                  {/* Order flips so the subtraction always reads top-down:
                      loans − net assets = still to go, or net assets −
                      loans = surplus once covered. */}
                  <div className="flex justify-between gap-6">
                    <dt className="text-muted-foreground">
                      {covered ? "Net assets" : "Loans"}
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {formatMoney(covered ? netAssets : loansOutstanding)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-6">
                    <dt className="pl-4 text-muted-foreground">
                      {covered ? "− Loans" : "− Net assets"}
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {formatMoney(covered ? -loansOutstanding : -netAssets)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-6 border-t pt-1">
                    <dt className="font-medium">
                      {covered ? "= Surplus" : "= Still to go"}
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
