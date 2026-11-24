import { describe, expect, it } from 'vitest';

import {
  chipsOf,
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  hasFilters,
  removeChip,
} from './ledger_filters.js';

describe('ledger_filters', () => {
  it('vai e volta pela URL sem perder parâmetros alheios', () => {
    const f = {
      ...EMPTY_FILTERS,
      q: 'luz',
      tipo: ['DESPESA', 'RECEITA'],
      cartao: ['c1'],
    };
    const params = filtersToParams(f, new URLSearchParams('agrupar=tipo'));
    expect(params.get('agrupar')).toBe('tipo');
    expect(filtersFromParams(params)).toEqual(f);
  });

  it('o filtro de cartão chega pela URL, como no link de uma fatura', () => {
    const f = filtersFromParams(new URLSearchParams('cartao=c1,c2'));
    expect(f.cartao).toEqual(['c1', 'c2']);
    expect(hasFilters(f)).toBe(true);
  });

  it('chips removíveis e limpeza', () => {
    const f = { ...EMPTY_FILTERS, q: 'x', situacao: ['previsto'] };
    const chips = chipsOf(f);
    expect(chips.map((c) => c.key)).toEqual(['q', 'situacao']);
    const left = chips.reduce(removeChip, f);
    expect(hasFilters(left)).toBe(false);
  });
});
