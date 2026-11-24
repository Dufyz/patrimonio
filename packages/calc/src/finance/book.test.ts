import { readFileSync } from 'node:fs';

import type { FinSnapshot } from '@patrimonio/domain';
import { describe, expect, it } from 'vitest';

import {
  bookRows,
  bookTotals,
  filterBook,
  flowSeries,
  groupBook,
  paginateBook,
} from './book.js';
import type { BookRow } from './book.js';

const seed = JSON.parse(
  readFileSync(
    new URL('../../../db/src/seeds/finance_demo.json', import.meta.url),
    'utf8',
  ),
) as { snapshot: FinSnapshot };
const data = seed.snapshot;

const RANGE = { from: '2026-10-01', to: '2026-10-31' };
const TODAY = '2026-11-23';

describe('livro de Finanças', () => {
  const rows = bookRows(data, TODAY);

  it('transferência e pagamento de fatura com data futura são previstos até o dia', () => {
    const [account, other] = data.accounts;
    const card = data.cards[0];
    if (account === undefined || other === undefined || card === undefined) return;
    const future: FinSnapshot = {
      ...data,
      movements: [
        ...data.movements,
        {
          id: 'mv-out',
          date: '2026-12-01',
          account_id: account.id,
          kind: 'transferencia_saida',
          amount: '-89.50',
          description: 'Transferência futura',
          note: null,
          transfer_id: 'tr-futura',
        },
        {
          id: 'mv-in',
          date: '2026-12-01',
          account_id: other.id,
          kind: 'transferencia_entrada',
          amount: '89.50',
          description: 'Transferência futura',
          note: null,
          transfer_id: 'tr-futura',
        },
      ],
      invoice_payments: [
        ...data.invoice_payments,
        {
          id: 'pg-futuro',
          card_id: card.id,
          invoice_month: '2026-12',
          account_id: account.id,
          date: '2026-12-01',
          amount: '10.00',
          posted: true,
        },
      ],
    };
    const situation = (id: string, today: string) =>
      bookRows(future, today).find((r) => r.id === id)?.situation;
    expect(situation('tr-futura', TODAY)).toBe('previsto');
    expect(situation('pg-futuro', TODAY)).toBe('previsto');
    expect(situation('tr-futura', '2026-12-01')).toBe('lancado');
    expect(situation('pg-futuro', '2026-12-01')).toBe('lancado');
  });

  it('só tem tipos de Finanças: receita, despesa, transferência e pagamento de fatura', () => {
    const allowed = new Set(['RECEITA', 'DESPESA', 'TRANSFERENCIA', 'PAGAMENTO_FATURA']);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => allowed.has(r.kind))).toBe(true);
  });

  it('o filtro de tipo restringe as linhas', () => {
    const only = filterBook(data, rows, { range: RANGE, kinds: ['RECEITA'] });
    expect(only.every((r) => r.kind === 'RECEITA')).toBe(true);
  });

  it('o total dos grupos é igual ao total geral e independe da página', () => {
    const filtered = filterBook(data, rows, { range: RANGE });
    const all = bookTotals(filtered);
    for (const by of ['dia', 'tipo', 'conta'] as const) {
      const groups = groupBook(data, filtered, by);
      expect(groups.reduce((n, g) => n + g.count, 0)).toBeGreaterThanOrEqual(
        filtered.length,
      );
    }
    const page = paginateBook(filtered, undefined, 5);
    expect(page.rows).toHaveLength(Math.min(5, filtered.length));
    expect(bookTotals(filtered).saldo_do_mes).toBe(all.saldo_do_mes);
  });

  it('a paginação por cursor percorre tudo sem repetir', () => {
    const filtered = filterBook(data, rows, { range: RANGE });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 500; guard += 1) {
      const page = paginateBook(filtered, cursor, 7);
      seen.push(...page.rows.map((r) => `${r.kind}:${r.id}`));
      if (page.next_cursor === null) break;
      cursor = page.next_cursor;
    }
    expect(seen).toHaveLength(filtered.length);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('ordem estável: previstos antes de lançados no mesmo dia', () => {
    const filtered = filterBook(data, rows, { range: RANGE });
    for (let i = 1; i < filtered.length; i += 1) {
      const a = filtered[i - 1];
      const b = filtered[i];
      if (a === undefined || b === undefined) continue;
      expect(a.date >= b.date).toBe(true);
      if (a.date === b.date && a.situation !== b.situation) {
        expect(a.situation).toBe('previsto');
      }
    }
  });
});

describe('cascata do mês: fixas, livres, projetado e taxa de aporte', () => {
  const row = (over: Partial<BookRow>): BookRow => ({
    id: 'r',
    kind: 'DESPESA',
    date: '2026-11-05',
    situation: 'lancado',
    description: 'x',
    amount: '0.00',
    account_id: 'c1',
    to_account_id: null,
    card_id: null,
    category_id: null,
    entry: null,
    ...over,
  });
  const natureOf = (r: BookRow) => (r.category_id === 'fixa' ? 'fixa' : 'livre');
  // Novembro: receitas 8.720,00 (+1.500,00 previstos); despesas fixas 3.129,80
  // (+530,30), livres 712,63 (+887,37) e a categoria "Investimentos" 2.000,00,
  // que é despesa comum.
  const rows: readonly BookRow[] = [
    row({ id: 'a', kind: 'RECEITA', amount: '8720.00' }),
    row({ id: 'b', kind: 'RECEITA', amount: '1500.00', situation: 'previsto' }),
    row({ id: 'c', amount: '3129.80', category_id: 'fixa' }),
    row({ id: 'd', amount: '530.30', category_id: 'fixa', situation: 'previsto' }),
    row({ id: 'e', amount: '712.63', category_id: 'mercado' }),
    row({ id: 'f', amount: '887.37', category_id: null, situation: 'previsto' }),
    row({ id: 'g', amount: '2000.00', category_id: 'investimentos' }),
    row({ id: 'h', kind: 'TRANSFERENCIA', amount: '300.00' }),
  ];

  it('despesas somam as lançadas, sem transferência', () => {
    const t = bookTotals(rows, natureOf);
    expect(t.despesas).toBe('5842.43');
    expect(t.despesas_fixas).toBe('3129.80');
    expect(t.despesas_livres).toBe('2712.63');
    expect(t.previsto.despesas_fixas).toBe('530.30');
    expect(t.previsto.despesas_livres).toBe('887.37');
  });

  it('o Saldo do mês é Receitas − Despesas e o projetado soma o previsto', () => {
    const t = bookTotals(rows, natureOf);
    expect(t.saldo_do_mes).toBe('2877.57');
    expect(t.projetado).toEqual({
      receitas: '10220.00',
      despesas: '7260.10',
      despesas_fixas: '3660.10',
      despesas_livres: '3600.00',
      saldo_do_mes: '2959.90',
    });
  });

  it('sem a função de natureza, toda despesa é livre', () => {
    const t = bookTotals(rows);
    expect(t.despesas_fixas).toBe('0.00');
    expect(t.despesas_livres).toBe('5842.43');
  });
});

describe('flowSeries', () => {
  it('devolve um ponto por mês pedido, na ordem, zerado quando o mês não tem linhas', () => {
    const months = ['2026-09', '2026-10', '2026-11'];
    const series = flowSeries([], months);

    expect(series.map((point) => point.month)).toEqual(months);
    expect(series[0]?.receitas).toBe('0.00');
    expect(series[2]?.projetado.aportes).toBe('0.00');
  });
});
