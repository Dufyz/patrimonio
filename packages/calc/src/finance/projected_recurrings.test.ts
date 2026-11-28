import { readFileSync } from 'node:fs';

import type { FinSnapshot } from '@patrimonio/domain';
import { describe, expect, it } from 'vitest';

import { createRecurring } from './catalog.js';
import type { RecurringInput } from './catalog.js';
import {
  nextPlanned,
  plannedStatement,
  projectedBalance,
  projectedParts,
} from './forecast.js';
import { skipMonth, syncRecurring, withProjectedRecurrings } from './recurring.js';

const fixture = JSON.parse(
  readFileSync(
    new URL('../../../db/src/seeds/finance_nov.json', import.meta.url),
    'utf8',
  ),
) as { snapshot: FinSnapshot };
// Sem os recorrentes do seed: cada teste cria os seus.
const base: FinSnapshot = {
  ...fixture.snapshot,
  recurrings: [],
  skips: [],
  entries: fixture.snapshot.entries.filter((e) => e.recurring_id === null),
};
const TODAY = '2026-11-23';
const despesa = base.categories.find((c) => c.kind === 'despesa')?.id as string;

let n = 0;
const newId = (): string => `id-${++n}`;

const vivo: RecurringInput = {
  name: 'Internet móvel Vivo',
  kind: 'despesa',
  category_id: despesa,
  source: { type: 'conta', id: 'itau' },
  day: 1,
  mode: 'automatico',
  amount: '62.00',
};

/** Cria o recorrente e roda a rotina do dia, como a api faz. */
const withRecurring = (input: RecurringInput, today = TODAY) => {
  const created = createRecurring(base, input, newId);
  if (created.isFailure()) throw new Error(JSON.stringify(created.value));
  return {
    data: syncRecurring(created.value.data, today, newId),
    recurring: created.value.recurring,
  };
};

describe('recorrentes dos meses à frente na projeção', () => {
  it('o previsto de dezembro entra no extrato previsto antes de dezembro começar', () => {
    const { data } = withRecurring(vivo);
    const lines = plannedStatement(data, 'itau', TODAY, {
      from: '2026-11-01',
      to: '2026-12-02',
    });
    const december = lines.find((l) => l.date === '2026-12-01' && l.origin === 'despesa');
    expect(december).toMatchObject({ amount: '-62.00', entry_id: null });
    expect(december?.description).toBe('Internet móvel Vivo');
  });

  it('entra no saldo previsto e não grava nada', () => {
    const { data } = withRecurring(vivo);
    const itau = (upTo: string) =>
      Number(projectedParts(data, upTo, TODAY, 'itau').saldo);
    expect(itau('2026-12-01') - itau('2026-11-30')).toBeCloseTo(-62, 2);
    const augmented = withProjectedRecurrings(data, TODAY, '2027-02-28');
    expect(augmented.entries.length - data.entries.length).toBe(3);
    expect(data.entries.some((e) => e.id.startsWith('proj:'))).toBe(false);
  });

  it('quando o mês começa e o previsto é gravado, não conta duas vezes', () => {
    const { data } = withRecurring(vivo);
    const before = Number(projectedBalance(data, '2026-12-15', TODAY));
    const december = syncRecurring(data, '2026-12-01', newId);
    expect(withProjectedRecurrings(december, '2026-12-01', '2026-12-31')).toBe(december);
    // Em 01/12 o automático foi lançado: sai do saldo de hoje em vez do previsto.
    expect(Number(projectedBalance(december, '2026-12-15', '2026-12-01'))).toBeCloseTo(
      before,
      2,
    );
  });

  it('mês pulado e recorrente pausado ficam de fora', () => {
    const { data, recurring } = withRecurring(vivo);
    const skipped = skipMonth(data, recurring.id, '2026-12', TODAY);
    expect(withProjectedRecurrings(skipped, TODAY, '2026-12-31')).toBe(skipped);
    const paused: FinSnapshot = {
      ...data,
      recurrings: data.recurrings.map((r) => ({ ...r, active: false })),
    };
    expect(withProjectedRecurrings(paused, TODAY, '2026-12-31')).toBe(paused);
  });

  it('transferência recorrente aparece nas duas contas e não muda o total', () => {
    const { data } = withRecurring({
      name: 'Gasto livre',
      kind: 'transferencia',
      source: { type: 'conta', id: 'itau' },
      to_account_id: 'nubank-conta',
      day: 5,
      mode: 'automatico',
      amount: '1400.00',
    });
    const range = { from: '2026-12-01', to: '2026-12-31' };
    expect(
      plannedStatement(data, 'itau', TODAY, range).find(
        (l) => l.origin === 'transferencia',
      )?.amount,
    ).toBe('-1400.00');
    expect(
      plannedStatement(data, 'nubank-conta', TODAY, range).find(
        (l) => l.origin === 'transferencia',
      )?.amount,
    ).toBe('1400.00');
    expect(Number(projectedBalance(data, '2026-12-31', TODAY))).toBeCloseTo(
      Number(projectedBalance({ ...data, recurrings: [] }, '2026-12-31', TODAY)),
      2,
    );
  });

  it('o próximo previsto da conta considera o mês seguinte', () => {
    const { data } = withRecurring(vivo);
    // Sem os previstos avulsos e as faturas do seed: só o recorrente.
    const only: FinSnapshot = {
      ...data,
      entries: data.entries.filter((e) => e.status === 'lancada'),
      cards: [],
      card_items: [],
      invoice_payments: [],
    };
    expect(nextPlanned(only, 'itau', TODAY)).toMatchObject({
      date: '2026-12-01',
      amount: '-62.00',
    });
  });
});
