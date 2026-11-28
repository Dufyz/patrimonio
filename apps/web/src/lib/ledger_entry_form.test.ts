import { describe, expect, it } from 'vitest';

import {
  effectRows,
  isValid,
  newDraft,
  switchKind,
  toRequest,
  validateDraft,
} from './ledger_entry_form.js';

const TODAY = '2026-11-13';
const filled = {
  ...newDraft(TODAY, { accountId: 'a1' }),
  description: 'Mercado',
  amount: '12,50',
  categoryId: 'c1',
};

describe('ledger_entry_form', () => {
  it('contexto preenche a conta; tipo inicial é despesa', () => {
    const d = newDraft(TODAY, { accountId: 'a1' });
    expect(d.kind).toBe('DESPESA');
    expect(d.accountId).toBe('a1');
    expect(d.date).toBe(TODAY);
  });

  it('`1.000` (o que a máscara escreve para mil) vale mil, e não um', () => {
    const draft = { ...filled, amount: '1.000' };
    expect(validateDraft(draft)).toEqual({});
    expect(JSON.stringify(toRequest(draft))).toContain('"1000"');
  });

  it('trocar de tipo mantém os campos compatíveis e limpa a categoria', () => {
    const d = switchKind(filled, 'RECEITA');
    expect(d).toMatchObject({
      kind: 'RECEITA',
      description: 'Mercado',
      amount: '12,50',
      categoryId: '',
    });
  });

  it('aceita data futura em qualquer tipo', () => {
    for (const kind of [
      'TRANSFERENCIA',
      'PAGAMENTO_FATURA',
      'RECEITA',
      'DESPESA',
    ] as const) {
      const errors = validateDraft({ ...filled, kind, date: '2026-12-01' });
      expect(errors.date).toBeUndefined();
    }
  });

  it('valida valor > 0 e campos obrigatórios', () => {
    expect(isValid(validateDraft(filled))).toBe(true);
    expect(validateDraft({ ...filled, amount: '0' }).amount).toBeDefined();
    expect(validateDraft({ ...filled, description: ' ' }).description).toBeDefined();
  });

  it('monta o corpo com ponto decimal e pagamento pela conta', () => {
    expect(toRequest(filled).body).toMatchObject({
      kind: 'despesa',
      amount: '12.50',
      payments: [{ source_type: 'conta', source_id: 'a1' }],
    });
  });

  it('efeito: saldo da conta e mês em centavos', () => {
    const rows = effectRows({
      accounts: [{ account_id: 'a', name: 'Nubank', before: '100.00', after: '87.50' }],
      months: [],
      warnings: [],
    });
    expect(rows).toEqual([{ label: 'Saldo · Nubank', before: 10000, after: 8750 }]);
  });

  it('transferência: origem e destino distintos, sem categoria, vai para /transfers', () => {
    const t = {
      ...switchKind(filled, 'TRANSFERENCIA'),
      description: '',
      toAccountId: 'a2',
    };
    expect(isValid(validateDraft(t))).toBe(true);
    expect(validateDraft({ ...t, toAccountId: 'a1' }).toAccountId).toBeDefined();
    expect(toRequest(t)).toMatchObject({
      path: '/api/finance/transfers',
      body: { from_account_id: 'a1', to_account_id: 'a2', amount: '12.50', note: null },
    });
  });

  it('pagamento de fatura: cartão obrigatório, vai para /invoices/:mês/payments', () => {
    const base = { ...switchKind(filled, 'PAGAMENTO_FATURA'), description: '' };
    expect(validateDraft(base).cardId).toBeDefined();
    const pay = {
      ...base,
      cardId: 'k1',
      month: '2026-11',
      accountId: 'a1',
      amount: '450,10',
    };
    expect(isValid(validateDraft(pay))).toBe(true);
    expect(toRequest(pay)).toEqual({
      path: '/api/finance/cards/k1/invoices/2026-11/payments',
      body: { account_id: 'a1', date: TODAY, amount: '450.10' },
    });
  });
});

describe('effectRows · Em contas, total devido e Livre após faturas (CRT-06)', () => {
  it('só mostra o que a movimentação move', () => {
    const rows = effectRows({
      wealth: {
        em_contas: { before: '1462.51', after: '1162.51' },
        total_devido: { before: '4268.37', after: '3968.37' },
        livre: { before: '0.00', after: '0.00' },
        falta: { before: '2805.86', after: '2805.86' },
      },
      accounts: [],
      months: [],
    } as never);
    expect(rows.map((r) => r.label)).toEqual(['Em contas', 'Total devido']);
    expect(rows[0]).toMatchObject({ before: 146251, after: 116251 });
  });
});
