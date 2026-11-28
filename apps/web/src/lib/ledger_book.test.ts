import { describe, expect, it } from 'vitest';

import type { BookRowResource } from '@patrimonio/contracts';

import {
  balanceOf,
  dayLabel,
  exportRows,
  sectionsOfGroups,
  overdueNote,
  plannedSection,
  postedBalance,
  sectionsByDay,
  signOf,
} from './ledger_book.js';

const row = (over: Partial<BookRowResource>): BookRowResource => ({
  id: 'x',
  kind: 'DESPESA',
  date: '2026-11-11',
  situation: 'lancado',
  description: 'd',
  amount: '10.00',
  account_id: 'a',
  to_account_id: null,
  card_id: null,
  category_id: null,
  entry: null,
  ...over,
});

describe('ledger_book', () => {
  it('rotula o dia com o dia da semana', () => {
    expect(dayLabel('2026-11-11')).toBe('Quarta, 11/11');
  });

  it('o sinal vem do tipo', () => {
    expect(signOf('RECEITA')).toBe('+');
    expect(signOf('DESPESA')).toBe('-');
    expect(signOf('TRANSFERENCIA')).toBe('');
  });

  it('agrupa por dia, mais novo primeiro', () => {
    const s = sectionsByDay([
      row({ id: '1', date: '2026-11-10' }),
      row({ id: '2', date: '2026-11-12' }),
      row({ id: '3', date: '2026-11-12' }),
    ]);
    expect(s.map((x) => [x.date, x.rows.length])).toEqual([
      ['2026-11-12', 2],
      ['2026-11-10', 1],
    ]);
  });

  it('a soma assinada fecha com o saldo do mês', () => {
    const rows = [
      row({ kind: 'RECEITA', amount: '5000.00' }),
      row({ kind: 'DESPESA', amount: '1200.50' }),
      row({ kind: 'DESPESA', amount: '77.00', situation: 'previsto' }),
    ];
    expect(postedBalance(rows)).toBe(
      balanceOf({ totals: { saldo_do_mes: '3799.50' } } as never),
    );
  });

  it('previstos do mais próximo ao mais distante, com vencidos contados', () => {
    const rows = [
      row({ id: 'a', situation: 'previsto', date: '2026-11-20' }),
      row({ id: 'b', situation: 'previsto', date: '2026-11-05' }),
      row({ id: 'c', situation: 'lancado', date: '2026-11-01' }),
    ];
    const p = plannedSection(rows, '2026-11-12');
    expect(p.rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(p.counter).toBe('2 previstos · 1 vencido');
    expect(overdueNote('2026-11-05', '2026-11-12')).toBe('venceu em 05/11');
    expect(overdueNote('2026-11-20', '2026-11-12')).toBeNull();
  });

  it('agrupa por tipo na ordem da prancha 2.2, previstos primeiro, contando previstos', () => {
    const totals = {} as never;
    const extra = {
      tag: null,
      sums: { lancado: '0.00', previsto: '0.00' },
      efeito: { lancado: '0.00', previsto: '0.00' },
      flow: null,
    };
    const groups = [
      {
        key: 'DESPESA',
        label: 'DESPESA',
        ...extra,
        totals,
        count: 2,
        rows: [row({ id: 'l' }), row({ id: 'p', situation: 'previsto' })],
      },
      {
        key: 'RECEITA',
        label: 'RECEITA',
        ...extra,
        totals,
        count: 1,
        rows: [row({ id: 'r', kind: 'RECEITA' })],
      },
    ];
    const s = sectionsOfGroups(groups, 'tipo', (k) => k);
    expect(s.map((g) => g.key)).toEqual(['DESPESA', 'RECEITA']);
    expect(s[0]?.rows.map((r) => r.id)).toEqual(['p', 'l']);
    expect(s[0]?.count).toBe(2);
  });

  it('exporta as linhas com sinal', () => {
    const rows = [
      row({ kind: 'DESPESA', amount: '10.5' }),
      row({ kind: 'RECEITA', amount: '20' }),
    ];
    const out = exportRows(rows, (k) => k);
    expect(out[1]?.[4]).toBe('-10.5');
    expect(out[2]?.[4]).toBe('20');
  });
});
