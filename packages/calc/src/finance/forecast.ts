import type { FinSnapshot } from '@patrimonio/domain';
import { isUndatedDate } from '@patrimonio/domain';

import { accountBalance, dailyTotalInAccounts, totalInAccounts } from './accounts.js';
import type { DailyBalance } from './accounts.js';
import { activeCards, cardInvoiceKeys, invoiceDue, invoiceRemaining } from './cards.js';
import { addDays, compareDates, endOfMonth, shiftMonthKey } from './dates.js';
import type { DateRange } from './dates.js';
import { ledgerPool } from './ledger.js';
import { isProjectedId, withProjectedRecurrings } from './recurring.js';
import { dec, money, total } from './money.js';

/**
 * Saldo previsto. Uma função para a Visão geral, Contas e qualquer outra leitura:
 *
 *   Em contas hoje + receitas previstas − despesas previstas
 *     − faturas que vencem até a data.
 *
 * Previstos vencidos continuam somando até serem lançados ou excluídos (RN-13).
 * A compra prevista no cartão sai da conta no vencimento da fatura, não na data
 * da compra: ela já está dentro do total da fatura, e por isso só os previstos
 * pagos direto da conta entram como despesa prevista.
 */

const fromAccounts = (
  entry: {
    readonly payments: readonly {
      readonly source_type: string;
      readonly source_id: string;
      readonly amount: string;
    }[];
    readonly amount: string;
  },
  accountId?: string,
) =>
  entry.payments.length === 0
    ? accountId === undefined
      ? dec(entry.amount)
      : dec('0')
    : total(
        entry.payments
          .filter(
            (payment) =>
              payment.source_type === 'conta' &&
              (accountId === undefined || payment.source_id === accountId),
          )
          .map((payment) => dec(payment.amount)),
      );

/**
 * Transferências e pagamentos de fatura com data futura: ainda não estão no
 * saldo de hoje (que só conta até hoje) e saem ou entram na conta no dia. Com
 * `accountId`, só as pernas daquela conta; sem, as das contas ativas — e as duas
 * pernas de uma transferência entre elas se anulam.
 */
const scheduledMovements = (
  data: FinSnapshot,
  today: string,
  upTo: string,
  accountId?: string,
) => {
  const counts = (date: string, account: string): boolean =>
    compareDates(date, today) > 0 &&
    compareDates(date, upTo) <= 0 &&
    (accountId === undefined
      ? data.accounts.some((a) => a.id === account && !a.archived)
      : account === accountId);
  return {
    movements: data.movements.filter((m) => counts(m.date, m.account_id)),
    payments: data.invoice_payments.filter(
      (p) => p.posted && counts(p.date, p.account_id),
    ),
  };
};

export type ProjectedParts = {
  readonly em_contas: string;
  readonly entradas: string;
  readonly saidas: string;
  readonly faturas: string;
  readonly saldo: string;
};

/**
 * O saldo previsto ao fim de `upTo`, com as linhas que o compõem (VGR-04): de
 * todas as contas ativas ou, com `accountId`, só da conta
 * (CTA-01). Mesma fórmula nos dois casos.
 */
export const projectedParts = (
  stored: FinSnapshot,
  upTo: string,
  today: string,
  accountId?: string,
): ProjectedParts => {
  // Os recorrentes dos meses à frente entram calculados (ainda não estão gravados).
  const data = withProjectedRecurrings(stored, today, upTo);
  const planned = ledgerPool(data).filter(
    (entry) => entry.status === 'prevista' && compareDates(entry.date, upTo) <= 0,
  );
  const receitas = total(
    planned.filter((e) => e.kind === 'receita').map((e) => fromAccounts(e, accountId)),
  );
  const despesas = total(
    planned.filter((e) => e.kind === 'despesa').map((e) => fromAccounts(e, accountId)),
  );
  const faturas = total(
    activeCards(data)
      .filter((card) => accountId === undefined || card.pay_account_id === accountId)
      .flatMap((card) =>
        cardInvoiceKeys(data, card, today)
          .filter((key) => compareDates(invoiceDue(card, key), upTo) <= 0)
          .map((key) => invoiceRemaining(data, card, key)),
      ),
  );

  const scheduled = scheduledMovements(data, today, upTo, accountId);
  // Numa conta, cada perna conta pelo lado dela; no total, as pernas se anulam.
  const legs = scheduled.movements.map((m) => dec(m.amount));
  const moved = total(legs);
  const movedIn =
    accountId === undefined
      ? moved.gt(0)
        ? moved
        : dec('0')
      : total(legs.filter((v) => v.gt(0)));
  const movedOut =
    accountId === undefined
      ? moved.lt(0)
        ? moved.neg()
        : dec('0')
      : total(legs.filter((v) => v.lt(0))).neg();
  const paidAhead = total(scheduled.payments.map((p) => dec(p.amount)));

  const base =
    accountId === undefined
      ? totalInAccounts(stored, today)
      : dec(accountBalance(stored, accountId, today));
  const entradas = receitas.plus(movedIn);
  const saidas = despesas.plus(movedOut);
  const allFaturas = faturas.plus(paidAhead);
  return {
    em_contas: money(base),
    entradas: money(entradas),
    saidas: money(saidas),
    faturas: money(allFaturas),
    saldo: money(base.plus(entradas).minus(saidas).minus(allFaturas)),
  };
};

export const projectedBalance = (
  data: FinSnapshot,
  upTo: string,
  today: string,
  accountId?: string,
): string => projectedParts(data, upTo, today, accountId).saldo;

export type ForecastPoint = {
  readonly date: string;
  readonly balance: string;
  /** Falso no trecho realizado, verdadeiro no previsto. */
  readonly forecast: boolean;
};

export type Forecast = {
  readonly points: readonly ForecastPoint[];
  /** O menor saldo da série, com a data em que acontece. */
  readonly lowest: { readonly date: string; readonly balance: string } | null;
  readonly at_end: string;
};

/** A série diária: realizado até hoje, previsto depois, e o menor saldo com a data. */
export const forecastSeries = (
  data: FinSnapshot,
  range: DateRange,
  today: string,
): Forecast => {
  const realized: readonly DailyBalance[] =
    compareDates(range.from, today) <= 0 ? dailyTotalInAccounts(data, range, today) : [];
  const points: ForecastPoint[] = realized.map((p) => ({ ...p, forecast: false }));

  let date = realized.length === 0 ? range.from : addDays(today, 1);
  if (compareDates(date, range.from) < 0) date = range.from;
  for (; compareDates(date, range.to) <= 0; date = addDays(date, 1)) {
    points.push({
      date,
      balance: projectedBalance(data, date, today),
      forecast: true,
    });
  }

  let lowest: Forecast['lowest'] = null;
  for (const point of points) {
    if (lowest === null || dec(point.balance).lt(lowest.balance)) {
      lowest = { date: point.date, balance: point.balance };
    }
  }

  return {
    points,
    lowest,
    at_end: points.at(-1)?.balance ?? money(totalInAccounts(data, today)),
  };
};

export type NextPlanned = {
  readonly date: string;
  readonly label: string;
  /** Com sinal: positivo entra na conta, negativo sai. */
  readonly amount: string;
};

/**
 * CTA-01 · O próximo previsto de uma conta: a linha mais próxima entre os
 * lançamentos previstos que passam por ela e
 * as faturas dos cartões que ela paga. Vencidos contam até serem lançados (RN-13).
 */
export const nextPlanned = (
  stored: FinSnapshot,
  accountId: string,
  today: string,
): NextPlanned | null => {
  // Até o fim do mês seguinte: todo recorrente ativo cai nesse intervalo.
  const data = withProjectedRecurrings(
    stored,
    today,
    endOfMonth(`${shiftMonthKey(today.slice(0, 7), 1)}-01`),
  );
  const found: NextPlanned[] = [];
  for (const entry of ledgerPool(data)) {
    if (entry.status !== 'prevista' || isUndatedDate(entry.date)) continue;
    const part = fromAccounts(entry, accountId);
    if (part.lte(0)) continue;
    found.push({
      date: entry.date,
      label: entry.description,
      amount: money(entry.kind === 'receita' ? part : part.neg()),
    });
  }
  for (const card of activeCards(data)) {
    if (card.pay_account_id !== accountId) continue;
    for (const key of cardInvoiceKeys(data, card, today)) {
      const remaining = invoiceRemaining(data, card, key);
      if (remaining.lte(0)) continue;
      found.push({
        date: invoiceDue(card, key),
        label: `fatura ${card.name}`,
        amount: money(remaining.neg()),
      });
    }
  }
  const ahead = scheduledMovements(data, today, '9999-12-30', accountId);
  for (const movement of ahead.movements) {
    found.push({
      date: movement.date,
      label: movement.description,
      amount: money(dec(movement.amount)),
    });
  }
  for (const payment of ahead.payments) {
    const card = data.cards.find((c) => c.id === payment.card_id);
    found.push({
      date: payment.date,
      label: `fatura ${card?.name ?? ''}`.trim(),
      amount: money(dec(payment.amount).neg()),
    });
  }
  return found.sort((a, b) => compareDates(a.date, b.date))[0] ?? null;
};

export type PlannedStatementLine = {
  readonly id: string;
  readonly date: string;
  readonly origin: 'receita' | 'despesa' | 'fatura' | 'transferencia';
  readonly description: string;
  /** Com sinal: positivo entra na conta, negativo sai. */
  readonly amount: string;
  /** Transferência: o id que liga as duas pernas. */
  readonly transfer_id?: string | null;
  /** O recorrente que gerou a linha (ou que ainda vai gerá-la). */
  readonly recurring_id?: string | null;
  /** O saldo previsto da conta logo depois desta linha. */
  readonly balance_after: string;
  readonly entry_id: string | null;
  readonly category_id: string | null;
  readonly card_id: string | null;
};

/**
 * CTA-02 · As linhas previstas de uma conta dentro do período, com o saldo
 * previsto depois de cada uma, partindo do saldo de hoje. Mesma fórmula do saldo
 * previsto de Contas: lançamentos previstos, faturas e as transferências e
 * pagamentos de fatura com data futura.
 */
export const plannedStatement = (
  stored: FinSnapshot,
  accountId: string,
  today: string,
  range: DateRange,
): readonly PlannedStatementLine[] => {
  const data = withProjectedRecurrings(stored, today, range.to);
  type Raw = Omit<PlannedStatementLine, 'balance_after'> & { readonly rank: number };
  const inside = (date: string): boolean =>
    compareDates(date, range.from) >= 0 && compareDates(date, range.to) <= 0;
  const raw: Raw[] = [];
  for (const entry of ledgerPool(data)) {
    if (entry.status !== 'prevista' || !inside(entry.date)) continue;
    const part = fromAccounts(entry, accountId);
    if (part.lte(0)) continue;
    raw.push({
      id: entry.id,
      date: entry.date,
      origin: entry.kind === 'receita' ? 'receita' : 'despesa',
      description: entry.description,
      amount: money(entry.kind === 'receita' ? part : part.neg()),
      // O previsto projetado ainda não existe: não há lançamento para abrir.
      entry_id: isProjectedId(entry.id) ? null : entry.id,
      recurring_id: entry.recurring_id,
      category_id: entry.category_id,
      card_id: null,
      rank: entry.kind === 'receita' ? 0 : 1,
    });
  }
  for (const card of activeCards(data)) {
    if (card.pay_account_id !== accountId) continue;
    for (const key of cardInvoiceKeys(data, card, today)) {
      const due = invoiceDue(card, key);
      const remaining = invoiceRemaining(data, card, key);
      if (remaining.lte(0) || !inside(due)) continue;
      raw.push({
        id: `fatura:${card.id}:${key}`,
        date: due,
        origin: 'fatura',
        description: `Pagamento da fatura ${card.name}`,
        amount: money(remaining.neg()),
        entry_id: null,
        category_id: null,
        card_id: card.id,
        rank: 2,
      });
    }
  }
  const ahead = scheduledMovements(data, today, range.to, accountId);
  for (const movement of ahead.movements) {
    if (!inside(movement.date)) continue;
    const amount = dec(movement.amount);
    raw.push({
      id: movement.id,
      date: movement.date,
      origin: 'transferencia',
      description: movement.description,
      amount: money(amount),
      transfer_id: movement.transfer_id,
      recurring_id: movement.recurring_id ?? null,
      entry_id: null,
      category_id: null,
      card_id: null,
      rank: amount.gt(0) ? 0 : 1,
    });
  }
  for (const payment of ahead.payments) {
    if (!inside(payment.date)) continue;
    const card = data.cards.find((c) => c.id === payment.card_id);
    raw.push({
      id: payment.id,
      date: payment.date,
      origin: 'fatura',
      description: `Pagamento da fatura ${card?.name ?? ''}`.trim(),
      amount: money(dec(payment.amount).neg()),
      entry_id: null,
      category_id: null,
      card_id: payment.card_id,
      rank: 2,
    });
  }
  raw.sort((a, b) => compareDates(a.date, b.date) || a.rank - b.rank);
  let balance = dec(accountBalance(stored, accountId, today));
  return raw.map(({ rank: _rank, ...line }) => {
    balance = balance.plus(line.amount);
    return { ...line, balance_after: money(balance) };
  });
};
