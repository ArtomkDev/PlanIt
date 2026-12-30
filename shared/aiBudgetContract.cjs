const MONTHLY_BUDGETS = Object.freeze({ guest: 10_000, free: 50_000, premium: 400_000 });
const AI_QUOTA_HEADER = 'X-PlanIt-AI-Quota';
const RECEIPT_TTL_MS = 2 * 86_400_000;
// Previous Free builds clamp both the reported limit and usage to these scales.
const LEGACY_QUOTA_STEPS = Object.freeze({ assistant: 3, recognition: 10 });
const MIN_ASSISTANT_RESERVE_MICROS = 2_000;
const MIN_BUDGET_MICROS = 5_000;
const MAX_BUDGET_MICROS = 5_000_000;
const BUDGET_STEP_MICROS = 1_000;

function isMonthlyBudget(micros) {
  return Number.isInteger(micros) && micros >= MIN_BUDGET_MICROS && micros <= MAX_BUDGET_MICROS
    && micros % BUDGET_STEP_MICROS === 0;
}

function isAssistantDailyBudget(micros) {
  return Number.isSafeInteger(micros) && (micros === 0 || (micros >= MIN_ASSISTANT_RESERVE_MICROS && micros <= 100_000_000));
}

function giftBudgetMicros(premium, days) {
  return Math.round(premium * days / 30);
}

function monthlyBudgets(settings) {
  const configured = settings?.monthlyMicros;
  if (configured !== undefined && (!configured || typeof configured !== 'object' || Array.isArray(configured))) {
    throw new Error('invalid_limit');
  }
  const budgets = {};
  for (const [tier, fallback] of Object.entries(MONTHLY_BUDGETS)) {
    const micros = configured?.[tier] === undefined ? fallback : configured[tier];
    if (!isMonthlyBudget(micros)) throw new Error('invalid_limit');
    budgets[tier] = micros;
  }
  if (budgets.guest > budgets.free || budgets.free >= budgets.premium) throw new Error('invalid_limit');
  return budgets;
}

module.exports = {
  AI_QUOTA_HEADER, LEGACY_QUOTA_STEPS, RECEIPT_TTL_MS, giftBudgetMicros,
  MONTHLY_BUDGETS, MIN_BUDGET_MICROS, MAX_BUDGET_MICROS, BUDGET_STEP_MICROS, isMonthlyBudget, monthlyBudgets,
  MIN_ASSISTANT_RESERVE_MICROS, isAssistantDailyBudget,
};
