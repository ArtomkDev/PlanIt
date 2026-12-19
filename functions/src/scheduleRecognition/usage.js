// Standard GPT-6 Luna rates, in thousandths of a microdollar per token.
// Keep the reservation on an ambiguous timeout or missing usage report.
export const MAX_OUTPUT_TOKENS = 24_000;
export const RESERVE_MICROS = 50_000;
export const DEFAULT_DAILY_MICROS = 500_000;

export function recognitionUsage(usage, regional = false) {
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const written = usage?.input_tokens_details?.cache_write_tokens ?? 0;
  if (![input, output, cached, written].every(n => Number.isSafeInteger(n) && n >= 0)
    || !input || cached + written > input) return null;
  const nano = (input - cached - written) * 100 + cached * 10 + written * 125 + output * 500;
  return { input, output, cached, written, regional, estimatedMicros: Math.ceil(nano * (regional ? 11 : 10) / 10000) };
}
