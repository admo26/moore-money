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
 * Fully lit (roof included) means assets alone cover the loans. Past
 * that point a sun rises above the roof: its level uses the same scale
 * (roof peak = 100% covered, sun level = net assets ÷ loans), with a
 * dotted line at the sun's level labelled with the exact surplus. The
 * sun's position is capped at 200% covered so it stays in frame; the
 * label and the sums beside the chart always show the exact amount.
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
  // The house is shorter than the canvas so there is headroom above the
  // roof for the sun: at the same scale, 200% covered puts the sun one
  // full house-height above the peak.
  const groundY = 235;
  const peakY = 130;
  const houseHeight = groundY - peakY;
  const fillRatio = mortgageFree ? 1 : Math.min(Math.max(ratio, 0), 1);
  const fillHeight = fillRatio * houseHeight;
  const fullyLit = mortgageFree || covered;
  // Window centre sits at y=191; it glows once the light reaches it.
  const windowLit = fillRatio >= (groundY - 191) / houseHeight;
  const silhouette = `M 94 ${groundY} L 94 165 L 160 ${peakY} L 226 165 L 226 ${groundY} Z`;
  // Sun level: same scale as the fill, so the gap between the roof peak
  // and the dotted line is the surplus as a proportion of the loans.
  // Position capped at 200% covered; the label stays exact.
  const surplus = netAssets - loansOutstanding;
  const showSun = covered && surplus > 0;
  const sunRatio = Math.min(ratio, 2);
  const sunY = groundY - sunRatio * houseHeight;
  const sunCapped = ratio > 2;
  const reduceMotion = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const clipId = `house-clip-${uid}`;
  const gradientId = `house-light-${uid}`;

  const summary = mortgageFree
    ? `No loans outstanding. Net assets ${formatMoney(netAssets)}.`
    : covered
      ? `Net assets ${formatMoney(netAssets)}, loans ${formatMoney(loansOutstanding)}, ${percent?.toFixed(1)}% covered, surplus ${formatMoney(surplus)} above the loans.`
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
            viewBox="0 0 320 255"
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
            {/* Short rays around the roof when fully lit but not yet
                past it; once there is a surplus the sun takes over. */}
            {fullyLit && !showSun && (
              <g
                stroke="var(--chart-4)"
                strokeWidth={2.5}
                strokeLinecap="round"
                opacity={0.65}
              >
                <path d="M 160 100 L 160 114" />
                <path d="M 96 122 L 104 134" />
                <path d="M 224 122 L 216 134" />
                <path d="M 58 160 L 72 166" />
                <path d="M 262 160 L 248 166" />
              </g>
            )}
            {/* Sun at the surplus level, same scale as the house:
                roof peak = loans, dotted line = net assets. */}
            {showSun && (
              <>
                <motion.line
                  x1={16}
                  x2={304}
                  stroke="var(--chart-4)"
                  strokeWidth={2}
                  strokeDasharray="2 6"
                  strokeLinecap="round"
                  opacity={0.8}
                  initial={{ y1: peakY, y2: peakY }}
                  animate={{ y1: sunY, y2: sunY }}
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { duration: 1.1, ease: "easeOut" }
                  }
                />
                <motion.g
                  initial={{ opacity: 0, y: peakY - sunY }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { duration: 1.1, ease: "easeOut" }
                  }
                >
                  <g
                    stroke="var(--chart-4)"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    opacity={0.8}
                  >
                    <path d={`M 160 ${sunY - 24} L 160 ${sunY - 18}`} />
                    <path d={`M 136 ${sunY} L 142 ${sunY}`} />
                    <path d={`M 178 ${sunY} L 184 ${sunY}`} />
                    <path d={`M 143 ${sunY - 17} L 147 ${sunY - 13}`} />
                    <path d={`M 177 ${sunY - 17} L 173 ${sunY - 13}`} />
                  </g>
                  <circle
                    cx={160}
                    cy={sunY}
                    r={13}
                    fill="#fbbf24"
                    stroke="var(--chart-4)"
                    strokeWidth={2.5}
                  />
                </motion.g>
                <text
                  x={304}
                  y={sunY - 8}
                  textAnchor="end"
                  fontSize={12}
                  fontWeight={600}
                  fill="var(--muted-foreground)"
                  className="tabular-nums"
                >
                  +{formatMoney(surplus)} surplus{sunCapped ? " (200%+)" : ""}
                </text>
              </>
            )}
            {/* House outline: roof peak = loans outstanding */}
            <g
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <path d={`M 78 173 L 160 ${peakY} L 242 173`} />
              <path d={`M 94 164 L 94 ${groundY} L 226 ${groundY} L 226 164`} />
              {/* Door and window; window glows when the light reaches it */}
              <path d={`M 146 ${groundY} L 146 205 L 174 205 L 174 ${groundY}`} />
              <rect
                x={110}
                y={181}
                width={20}
                height={20}
                rx={2}
                fill={windowLit ? "var(--chart-4)" : "none"}
                fillOpacity={windowLit ? 0.8 : undefined}
              />
              <path d="M 120 181 L 120 201 M 110 191 L 130 191" strokeWidth={1.5} />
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
                <div className="text-2xl font-semibold text-positive">
                  {Math.round(percent ?? 100)}% covered
                </div>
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
