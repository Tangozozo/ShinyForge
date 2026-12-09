// Exact probability math for legal PID reroll loops (zero visual threshold hacks).

import { UNBOUNDED_ROLLS } from './constants.ts';

export interface RerollPlan {
  targetDenominator: number;
  baseDenominator: number;
  totalRolls: number;
  extraRolls: number;
  actualProbability: number;
  actualDenominator: number;
  percent: number;
}

export function computeRerollPlan(
  targetDenominator: number,
  baseDenominator: 8192 | 4096 = 8192
): RerollPlan {
  if (
    !Number.isInteger(targetDenominator) ||
    targetDenominator < 1 ||
    targetDenominator > baseDenominator
  ) {
    throw new Error(
      `Le taux cible doit être un entier compris entre 1/1 et 1/${baseDenominator}.`
    );
  }

  // 1/1 = shiny garanti légal (relance jusqu'à obtenir un PID valide < 8 ou < 16)
  if (targetDenominator === 1) {
    return {
      targetDenominator: 1,
      baseDenominator,
      totalRolls: UNBOUNDED_ROLLS,
      extraRolls: UNBOUNDED_ROLLS,
      actualProbability: 1,
      actualDenominator: 1,
      percent: 100,
    };
  }

  const targetProb = 1 / targetDenominator;
  const baseProb = 1 / baseDenominator;

  // Solve 1 - (1 - p0)^R = p  =>  R = ln(1 - p) / ln(1 - p0)
  const rawRolls = Math.log(1 - targetProb) / Math.log(1 - baseProb);
  const totalRolls = Math.max(1, Math.round(rawRolls));
  const extraRolls = totalRolls - 1;
  const actualProbability = 1 - Math.pow(1 - baseProb, totalRolls);

  return {
    targetDenominator,
    baseDenominator,
    totalRolls,
    extraRolls,
    actualProbability,
    actualDenominator: 1 / actualProbability,
    percent: actualProbability * 100,
  };
}

export interface HuntStats {
  mean: number; // Expected encounters E[N] = 1 / p
  p50: number;  // Median encounters for 50 % cumulative probability
  p90: number;  // 90th percentile encounters for 90 % cumulative probability
}

// Compute geometric distribution milestones for a given per-encounter shiny probability p in (0, 1]
export function computeHuntStats(probability: number): HuntStats {
  if (!Number.isFinite(probability) || probability <= 0 || probability > 1) {
    throw new Error(`Probabilité de chasse invalide : ${probability}`);
  }
  if (probability >= 1) return { mean: 1, p50: 1, p90: 1 };
  const logMiss = Math.log(1 - probability);
  return {
    mean: Math.max(1, Math.round(1 / probability)),
    p50: Math.max(1, Math.ceil(Math.log(0.5) / logMiss)),
    p90: Math.max(1, Math.ceil(Math.log(0.1) / logMiss)),
  };
}
