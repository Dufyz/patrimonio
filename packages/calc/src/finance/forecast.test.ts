import { readFileSync } from 'node:fs';

import type { FinSnapshot } from '@patrimonio/domain';
import { describe, expect, it } from 'vitest';

import {
  nextPlanned,
  plannedStatement,
  projectedBalance,
  projectedParts,
} from './forecast.js';
import { totalInAccounts } from './accounts.js';
import { money } from './money.js';

const fixture = JSON.parse(
  readFileSync(
    new URL('../../../db/src/seeds/finance_nov.json', import.meta.url),
    'utf8',
  ),
) as {
  reference_date: string;
  snapshot: FinSnapshot;
};
const TODAY = fixture.reference_date;
const data = fixture.snapshot;

describe('saldo previsto', () => {
  it('hoje, sem nada vencendo, é o que há em contas menos o que já venceu e não foi pago', () => {
    const hoje = projectedBalance(data, TODAY, TODAY);
    expect(Number(hoje)).toBeLessThanOrEqual(Number(money(totalInAccounts(data, TODAY))));
  });

  it('previstos vencidos continuam somando enquanto não forem lançados', () => {
    const vencido = {
      ...data,
      entries: [
        ...data.entries,
        {
          ...data.entries[0]!,
          id: 'vencido-1',
          kind: 'despesa' as const,
          status: 'prevista' as const,
          date: '2026-10-01',
          amount: '100.00',
          installment: null,
          recurring_id: null,
          payments: [
            {
              source_type: 'conta' as const,
              source_id: 'itau',
              amount: '100.00',
              invoice_month: null,
            },
          ],
        },
      ],
    };
    const base = Number(projectedBalance(data, '2026-11-30', TODAY));
    expect(Number(projectedBalance(vencido, '2026-11-30', TODAY))).toBeCloseTo(
      base - 100,
      2,
    );
  });

  describe('transferência e pagamento de fatura com data futura', () => {
    const agendado: FinSnapshot = {
      ...data,
      movements: [
        ...data.movements,
        {
          id: 'mv-saida',
          date: '2026-12-01',
          account_id: 'itau',
          kind: 'transferencia_saida' as const,
          amount: '-89.50',
          description: 'Transferência para Nubank Conta',
          note: null,
          transfer_id: 'tr-1',
        },
        {
          id: 'mv-entrada',
          date: '2026-12-01',
          account_id: 'nubank-conta',
          kind: 'transferencia_entrada' as const,
          amount: '89.50',
          description: 'Transferência de Itaú Unibanco',
          note: null,
          transfer_id: 'tr-1',
        },
      ],
      invoice_payments: [
        ...data.invoice_payments,
        {
          id: 'pg-1',
          card_id: 'itau-visa',
          invoice_month: '2026-12',
          account_id: 'itau',
          date: '2026-11-28',
          amount: '50.00',
          posted: true,
        },
      ],
    };

    it('não mexem no saldo de hoje', () => {
      expect(money(totalInAccounts(agendado, TODAY))).toBe(
        money(totalInAccounts(data, TODAY)),
      );
    });

    it('saem e entram na conta no saldo previsto do dia em diante', () => {
      const itau = (snapshot: FinSnapshot, upTo: string) =>
        Number(projectedParts(snapshot, upTo, TODAY, 'itau').saldo);
      const nubank = (snapshot: FinSnapshot, upTo: string) =>
        Number(projectedParts(snapshot, upTo, TODAY, 'nubank-conta').saldo);
      expect(itau(agendado, '2026-11-27')).toBeCloseTo(itau(data, '2026-11-27'), 2);
      expect(nubank(agendado, '2026-11-30')).toBeCloseTo(nubank(data, '2026-11-30'), 2);
      expect(nubank(agendado, '2026-12-01')).toBeCloseTo(
        nubank(data, '2026-12-01') + 89.5,
        2,
      );
      // O pagamento já abate a fatura: no previsto ele sai na data dele, não no vencimento.
      expect(itau(agendado, '2026-12-31')).toBeCloseTo(
        itau(data, '2026-12-31') - 89.5,
        2,
      );
    });

    it('a transferência entre contas não muda o saldo previsto do total', () => {
      expect(Number(projectedBalance(agendado, '2026-11-27', TODAY))).toBeCloseTo(
        Number(projectedBalance(data, '2026-11-27', TODAY)),
        2,
      );
      expect(Number(projectedBalance(agendado, '2026-12-31', TODAY))).toBeCloseTo(
        Number(projectedBalance(data, '2026-12-31', TODAY)),
        2,
      );
    });

    it('aparecem nas linhas previstas do extrato da conta', () => {
      const lines = plannedStatement(agendado, 'itau', TODAY, {
        from: '2026-11-01',
        to: '2026-12-02',
      });
      const transfer = lines.find((l) => l.id === 'mv-saida');
      const payment = lines.find((l) => l.id === 'pg-1');
      expect(transfer).toMatchObject({ origin: 'transferencia', amount: '-89.50' });
      expect(payment).toMatchObject({ origin: 'fatura', amount: '-50.00' });
      const nubankLines = plannedStatement(agendado, 'nubank-conta', TODAY, {
        from: '2026-11-01',
        to: '2026-12-02',
      });
      expect(nubankLines.find((l) => l.id === 'mv-entrada')?.amount).toBe('89.50');
    });

    it('entram no próximo previsto da conta', () => {
      const next = nextPlanned(
        { ...agendado, entries: [], card_items: [] },
        'nubank-conta',
        TODAY,
      );
      expect(next).toMatchObject({ date: '2026-12-01', amount: '89.50' });
    });
  });
});
