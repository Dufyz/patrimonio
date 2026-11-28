import { readFileSync } from 'node:fs';

import type { FinSnapshot } from '@patrimonio/domain';
import { describe, expect, it } from 'vitest';

import { accountBalance } from './accounts.js';
import { bookRows } from './book.js';
import { createRecurring, updateRecurringFields } from './catalog.js';
import type { RecurringInput } from './catalog.js';
import { plannedStatement } from './forecast.js';
import {
  applyActiveEffects,
  nextOccurrence,
  pendingChanges,
  refreshPending,
  removeRecurring,
  skipMonth,
  syncRecurring,
} from './recurring.js';
import { deleteTransfer } from './transfers.js';

const fixture = JSON.parse(
  readFileSync(
    new URL('../../../db/src/seeds/finance_nov.json', import.meta.url),
    'utf8',
  ),
) as { snapshot: FinSnapshot };
const base: FinSnapshot = { ...fixture.snapshot, skips: [] };
const TODAY = '2026-11-23';

let n = 0;
const newId = (): string => `id-${++n}`;

const input: RecurringInput = {
  name: 'Gasto livre',
  kind: 'transferencia',
  source: { type: 'conta', id: 'itau' },
  to_account_id: 'nubank-conta',
  day: 30,
  mode: 'manual',
  amount: '1400.00',
};

const create = (data: FinSnapshot, extra: Partial<RecurringInput> = {}) => {
  const created = createRecurring(data, { ...input, ...extra }, newId);
  if (created.isFailure()) throw new Error(JSON.stringify(created.value));
  return created.value;
};

describe('transferência recorrente', () => {
  it('valida conta → conta, sem categoria e sem divisão', () => {
    const errors = (extra: Partial<RecurringInput>) => {
      const r = createRecurring(base, { ...input, ...extra }, newId);
      return r.isFailure() ? r.value.map((e) => e.code) : [];
    };
    expect(errors({})).toEqual([]);
    expect(errors({ to_account_id: 'itau' })).toContain('RECURRING_SAME_ACCOUNT');
    expect(errors({ to_account_id: null })).toContain('RECURRING_DESTINATION_INVALID');
    expect(errors({ source: { type: 'cartao', id: 'itau-visa' } })).toContain(
      'RECURRING_SOURCE_INVALID',
    );
    expect(errors({ category_id: base.categories[0]?.id ?? 'x' })).toContain(
      'RECURRING_CATEGORY_NOT_ALLOWED',
    );
  });

  it('é sempre automática e não tem categoria', () => {
    const { recurring } = create(base);
    expect(recurring).toMatchObject({
      kind: 'transferencia',
      mode: 'automatico',
      category_id: null,
      to_account_id: 'nubank-conta',
    });
  });

  it('gera a transferência do mês uma vez, prevista até o dia', () => {
    const { data, recurring } = create(base);
    const synced = syncRecurring(data, TODAY, newId);
    expect(syncRecurring(synced, TODAY, newId)).toBe(synced);
    const legs = synced.movements.filter((m) => m.recurring_id === recurring.id);
    expect(legs.map((m) => [m.account_id, m.amount, m.date]).sort()).toEqual([
      ['itau', '-1400.00', '2026-11-30'],
      ['nubank-conta', '1400.00', '2026-11-30'],
    ]);
    expect(legs.every((m) => m.description === 'Gasto livre')).toBe(true);
    // Não mexe no saldo de hoje; entra no extrato previsto das duas contas.
    expect(accountBalance(synced, 'itau', TODAY).toFixed(2)).toBe(
      accountBalance(base, 'itau', TODAY).toFixed(2),
    );
    const range = { from: '2026-11-01', to: '2026-11-30' };
    expect(
      plannedStatement(synced, 'itau', TODAY, range).find(
        (l) => l.origin === 'transferencia',
      )?.amount,
    ).toBe('-1400.00');
    const row = bookRows(synced, TODAY).find((r) => r.kind === 'TRANSFERENCIA');
    expect(row).toMatchObject({ situation: 'previsto', recurring_id: recurring.id });
    expect(nextOccurrence(synced, recurring, TODAY)).toBe('2026-11-30');
    // No dia, conta no saldo sozinha.
    expect(
      accountBalance(synced, 'itau', '2026-11-30')
        .minus(accountBalance(base, 'itau', '2026-11-30'))
        .toFixed(2),
    ).toBe('-1400.00');
  });

  it('pular o mês e excluir a transferência não deixam o mês ser gerado de novo', () => {
    const { data, recurring } = create(base);
    const synced = syncRecurring(data, TODAY, newId);
    const skipped = skipMonth(synced, recurring.id, '2026-11', TODAY);
    expect(skipped.movements.some((m) => m.recurring_id === recurring.id)).toBe(false);
    expect(syncRecurring(skipped, TODAY, newId).movements).toEqual(skipped.movements);

    const transferId = synced.movements.find((m) => m.recurring_id === recurring.id)
      ?.transfer_id as string;
    const deleted = deleteTransfer(synced, transferId);
    expect(deleted.skips).toContainEqual({
      recurring_id: recurring.id,
      month: '2026-11',
    });
    expect(syncRecurring(deleted, TODAY, newId).movements).toEqual(deleted.movements);
    expect(nextOccurrence(deleted, recurring, TODAY)).toBe('2026-12-30');
  });

  it('editar atualiza só a transferência que ainda não aconteceu', () => {
    const { data, recurring } = create(base);
    const synced = syncRecurring(data, TODAY, newId);
    const updated = updateRecurringFields(synced, recurring.id, {
      ...input,
      amount: '1500.00',
      day: 28,
    });
    if (updated.isFailure()) throw new Error('falhou');
    const refreshed = refreshPending(updated.value.data, updated.value.recurring, TODAY);
    const out = refreshed.movements.find(
      (m) => m.recurring_id === recurring.id && m.kind === 'transferencia_saida',
    );
    expect(out).toMatchObject({ amount: '-1500.00', date: '2026-11-28' });
    expect(pendingChanges(synced, refreshed, recurring.id, TODAY)).toEqual([
      expect.objectContaining({
        date_before: '2026-11-30',
        date_after: '2026-11-28',
        amount_before: '1400.00',
        amount_after: '1500.00',
      }),
    ]);
    // A que já aconteceu fica como está.
    const past = refreshPending(
      updated.value.data,
      updated.value.recurring,
      '2026-12-01',
    );
    expect(
      past.movements.find(
        (m) => m.recurring_id === recurring.id && m.amount === '-1400.00',
      ),
    ).toBeDefined();
  });

  it('trocar despesa ↔ transferência troca o pendente do mês pelo do tipo novo', () => {
    const despesa = base.categories.find((c) => c.kind === 'despesa')?.id ?? null;
    const asExpense: RecurringInput = {
      ...input,
      kind: 'despesa',
      category_id: despesa,
      to_account_id: null,
    };
    const created = createRecurring(base, asExpense, newId);
    if (created.isFailure()) throw new Error('falhou');
    const { recurring } = created.value;
    const synced = syncRecurring(created.value.data, TODAY, newId);
    expect(synced.entries.some((e) => e.recurring_id === recurring.id)).toBe(true);

    const toTransfer = updateRecurringFields(synced, recurring.id, input);
    if (toTransfer.isFailure()) throw new Error('falhou');
    const converted = syncRecurring(
      refreshPending(toTransfer.value.data, toTransfer.value.recurring, TODAY),
      TODAY,
      newId,
    );
    expect(toTransfer.value.recurring).toMatchObject({
      kind: 'transferencia',
      category_id: null,
      mode: 'automatico',
    });
    expect(converted.entries.some((e) => e.recurring_id === recurring.id)).toBe(false);
    expect(
      converted.movements.filter((m) => m.recurring_id === recurring.id),
    ).toHaveLength(2);

    const back = updateRecurringFields(converted, recurring.id, asExpense);
    if (back.isFailure()) throw new Error('falhou');
    const reverted = syncRecurring(
      refreshPending(back.value.data, back.value.recurring, TODAY),
      TODAY,
      newId,
    );
    expect(reverted.movements.some((m) => m.recurring_id === recurring.id)).toBe(false);
    expect(
      reverted.entries.filter(
        (e) => e.recurring_id === recurring.id && e.status === 'prevista',
      ),
    ).toHaveLength(1);
  });

  it('pausar e excluir tiram a transferência pendente e mantêm a que já aconteceu', () => {
    const { data, recurring } = create(base, { day: 5 });
    // Gerada em 01/11: o dia 5 já passou em 23/11.
    const happened = syncRecurring(data, '2026-11-01', newId);
    const later = syncRecurring(
      { ...happened, recurrings: happened.recurrings },
      '2026-12-01',
      newId,
    );
    const legs = (d: FinSnapshot) => d.movements.filter((m) => m.recurring_id != null);
    expect(legs(later)).toHaveLength(4);

    const paused = applyActiveEffects(
      later,
      { ...recurring, active: false },
      '2026-12-01',
      newId,
    );
    expect(legs(paused).map((m) => m.date)).toEqual(['2026-11-05', '2026-11-05']);

    const removed = removeRecurring(later, recurring.id, '2026-12-01');
    expect(removed.movements.filter((m) => m.date === '2026-11-05')).toHaveLength(2);
    expect(removed.movements.some((m) => m.date === '2026-12-05')).toBe(false);
    expect(removed.movements.some((m) => m.recurring_id === recurring.id)).toBe(false);
  });
});
