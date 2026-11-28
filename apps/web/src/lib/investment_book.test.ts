import { describe, expect, it } from 'vitest';

import type { InvestmentRowResource } from '../api/investment_book.js';
import { detailOf, exportRows, signOf } from './investment_book.js';

const row = (over: Partial<InvestmentRowResource>): InvestmentRowResource => ({
  id: 'x',
  kind: 'APORTE',
  date: '2026-11-11',
  description: 'Aporte em BOVA11',
  amount: '2592.80',
  portfolio_id: 'p1',
  portfolio_name: 'Longo prazo',
  asset_id: 'a1',
  asset_name: 'BOVA11',
  asset_class: 'acoes',
  quantity: '80',
  unit_price: '32.40',
  fees: '0.80',
  avg_price_before: '31.20',
  avg_price_after: '31.45',
  ...over,
});

const fmt = { money: (v: string) => `R$ ${v}`, quantity: (v: string) => v };

describe('livro de Investimentos (INV-03)', () => {
  it('o aporte diz quantidade × preço, taxas e o PM antes → depois, sem conta', () => {
    expect(detailOf(row({}), fmt)).toBe(
      '80 × R$ 32.40 + taxas R$ 0.80 · PM R$ 31.20 → R$ 31.45',
    );
  });

  it('sem taxas, sem PM ou fora de compra/venda o detalhe encurta', () => {
    expect(detailOf(row({ fees: '0.00' }), fmt)).not.toMatch(/taxas/);
    expect(detailOf(row({ avg_price_before: null }), fmt)).not.toMatch(/PM/);
    expect(detailOf(row({ kind: 'RESGATE' }), fmt)).not.toMatch(/PM/);
    expect(detailOf(row({ kind: 'PROVENTO' }), fmt)).toBeNull();
    expect(detailOf(row({ kind: 'EVENTO' }), fmt)).toBeNull();
  });

  it('o sinal: resgate e provento entram em caixa, aporte e evento não levam sinal', () => {
    expect(signOf('APORTE')).toBe('');
    expect(signOf('RESGATE')).toBe('+');
    expect(signOf('PROVENTO')).toBe('+');
    expect(signOf('EVENTO')).toBe('');
  });

  it('exporta com cabeçalho, carteira e ativo; evento sai sem valor', () => {
    const out = exportRows([row({}), row({ kind: 'EVENTO', amount: null })]);
    expect(out[0]).toContain('Carteira');
    expect(out[1]?.[8]).toBe('2592.80');
    expect(out[2]?.[8]).toBe('');
  });
});
