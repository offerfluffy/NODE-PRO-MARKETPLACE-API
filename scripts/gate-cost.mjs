import { readFileSync } from 'node:fs';
import { calculatePlanCostUsd } from '../src/mapping.ts';

function parseBudget(raw) {
  if (raw === undefined || raw.trim() === '') {
    return 20;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`COST_BUDGET_USD must be a non-negative number, got: "${raw}"`);
  }
  return value;
}

function main() {
  const planPath = process.env.PLAN_JSON?.trim() || '/tmp/hw32/plan.json';
  const budgetUsd = parseBudget(process.env.COST_BUDGET_USD);
  const rawJson = readFileSync(planPath, 'utf8');
  const plan = JSON.parse(rawJson);

  const planUsd = calculatePlanCostUsd(plan);
  const gate = planUsd <= budgetUsd ? 'pass' : 'fail';

  console.log(`budget-usd=${budgetUsd}`);
  console.log(`plan-usd=${planUsd}`);
  console.log(`gate=${gate}`);

  process.exit(gate === 'pass' ? 0 : 1);
}

main();
