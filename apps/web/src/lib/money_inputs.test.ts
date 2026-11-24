import { describe, expect, it } from 'vitest';

import { parseMoneyInput } from '../finance/lib/format.js';
import { parseMoneyText } from './investment_plan.js';
import { maskMoney, normalizeMoney } from './money_mask.js';
import { parseAmountInput as parsePlanned } from './planned_confirm.js';
import { parseAmountInput } from './positions.js';
import { parseAmountText } from './projection_view.js';
import { parseAmount } from './strategy.js';

/**
 * Todo campo de dinheiro usa o mesmo `MoneyInput`, e o que a máscara escreve tem
 * de ser aceito por qualquer leitor de valor: `1000` vira `1.000` no campo, e
 * `1.000` não pode ser recusado só porque falta o `,00`.
 */
const TYPED: readonly [string, number][] = [
  ['1000', 100000],
  ['1000,', 100000],
  ['1000,5', 100050],
  ['1.000,00', 100000],
  ['10000', 1000000],
  ['100', 10000],
  ['0,5', 50],
  ['12345,67', 1234567],
  ['1234567', 123456700],
];

describe('o que a máscara de dinheiro escreve é aceito por todos os leitores', () => {
  it.each(TYPED)('%s', (typed, cents) => {
    const masked = maskMoney(typed);
    const decimal = (cents / 100).toFixed(2);
    expect(Number(normalizeMoney(masked))).toBe(cents / 100);
    expect(parseMoneyInput(masked)).toBe(cents);
    expect(parseMoneyText(masked)).toBe(cents);
    expect(parsePlanned(masked)).toBe(decimal);
    expect(parseAmountText(masked)).toBe(decimal);
    expect(Number(parseAmountInput(masked))).toBe(cents / 100);
    expect(Number(parseAmount(masked))).toBe(cents / 100);
  });
});

describe('normalizeMoney', () => {
  it.each([
    ['1.000', '1000'],
    ['1.000,', '1000'],
    ['1.000,5', '1000.5'],
    ['1.250,50', '1250.50'],
    ['36.84', '36.84'],
    ['0,5', '0.5'],
  ])('%s → %s', (typed, expected) => {
    expect(normalizeMoney(typed)).toBe(expected);
  });
});
