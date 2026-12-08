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
