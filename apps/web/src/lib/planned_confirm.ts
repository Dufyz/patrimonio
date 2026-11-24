import { parseAmountInput as parseTypedAmount } from './positions.js';

/** LAN-06 · Valores do modal "Lançar previsto": estimado editável e data sugerida. */

/** Centavos ("150000") → decimal da API ("1500.00"), sem float. */
export const centsToDecimal = (cents: string): string => {
  const n = BigInt(cents);
  const abs = n < 0n ? -n : n;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${n < 0n ? '-' : ''}${whole}.${frac}`;
};

/**
 * Aceita o que a máscara de dinheiro escreve (`1.500`, `1.500,2`, `1.500,25`) e
 * `1500.25`; devolve decimal da API com duas casas, ou null. Zero é recusado.
 */
export const parseAmountInput = (text: string): string | null => {
  const parsed = parseTypedAmount(text.replace(/\s/g, ''));
  if (parsed === null || !/^\d+(\.\d{1,2})?$/.test(parsed)) return null;
  const [w = '0', f = ''] = parsed.split('.');
  const value = `${BigInt(w)}.${f.padEnd(2, '0')}`;
  return BigInt(w) === 0n && BigInt(f.padEnd(2, '0')) === 0n ? null : value;
};

/** A data do previsto, ou hoje se ela for futura. */
export const suggestedDate = (plannedDate: string, today: string): string =>
  plannedDate > today ? today : plannedDate;
