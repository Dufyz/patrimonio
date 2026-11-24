import type { FinCard, FinSnapshot } from '@patrimonio/domain';
import type { Decimal } from 'decimal.js';

import { totalInAccounts } from './accounts.js';
import {
  activeCards,
  cardInvoiceKeys,
  invoiceDue,
  invoiceRemaining,
  invoiceStatus,
} from './cards.js';
import { dec, max, money, total, ZERO } from './money.js';

/**
 * Dívida de cartão e Livre após faturas: funções puras sobre valores já somados.
 * Nenhuma tela refaz estas contas.
 */

export type FreeAfterInvoices = {
  /** Máx(0; Em contas − total devido). */
  readonly livre: string;
  /** Quanto falta para as contas cobrirem as faturas; zero quando cobrem. */
  readonly falta: string;
  readonly total_devido: string;
};

/** Faturas só subtraem de saldo em conta, no máximo até zerar. */
export const freeAfterInvoices = (
  emContas: string,
  openInvoices: string,
  closedToPay: string,
): FreeAfterInvoices => {
  const owed: Decimal = dec(openInvoices).plus(closedToPay);
  const balance = dec(emContas);
  return {
    livre: money(max(ZERO, balance.minus(owed))),
    falta: money(max(ZERO, owed.minus(balance))),
    total_devido: money(owed),
  };
};

export type InvoiceDebt = {
  /** Faturas abertas: compras ainda não fechadas, menos o que já foi pago. */
  readonly abertas: string;
  /** Fechadas a pagar: fechadas (ou parcialmente pagas) com saldo devedor. */
  readonly fechadas_a_pagar: string;
};

/**
 * Total devido = aberta + fechada a pagar, dos cartões ativos. A fatura
 * prevista (ciclo que ainda não abriu) e a paga não entram.
 */
export const invoiceDebt = (data: FinSnapshot, today: string): InvoiceDebt => {
  const open: Decimal[] = [];
  const closed: Decimal[] = [];
  for (const card of activeCards(data)) {
    for (const key of cardInvoiceKeys(data, card, today)) {
      const remaining = invoiceRemaining(data, card, key);
      if (remaining.lte(0)) continue;
      const status = invoiceStatus(data, card, key, today);
      if (status === 'aberta') open.push(remaining);
      else if (status === 'fechada' || status === 'parcial') closed.push(remaining);
    }
  }
  return { abertas: money(total(open)), fechadas_a_pagar: money(total(closed)) };
};

export type CardDebt = InvoiceDebt & {
  /** O vencimento mais próximo entre as faturas aberta e fechadas a pagar do cartão. */
  readonly next_due: string | null;
};

/** O mesmo critério de `invoiceDebt`, para um cartão só. */
export const cardDebt = (data: FinSnapshot, card: FinCard, today: string): CardDebt => {
  const open: Decimal[] = [];
  const closed: Decimal[] = [];
  const dues: string[] = [];
  for (const key of cardInvoiceKeys(data, card, today)) {
    const remaining = invoiceRemaining(data, card, key);
    if (remaining.lte(0)) continue;
    const status = invoiceStatus(data, card, key, today);
    if (status === 'aberta') open.push(remaining);
    else if (status === 'fechada' || status === 'parcial') closed.push(remaining);
    else continue;
    dues.push(invoiceDue(card, key));
  }
  return {
    abertas: money(total(open)),
    fechadas_a_pagar: money(total(closed)),
    next_due: dues.sort()[0] ?? null,
  };
};

export type FinanceSummary = FreeAfterInvoices &
  InvoiceDebt & { readonly em_contas: string };

/** Os números de contas e faturas de uma vez, para Visão geral, Contas e Cartões lerem o mesmo resultado. */
export const financeSummary = (data: FinSnapshot, today: string): FinanceSummary => {
  const emContas = money(totalInAccounts(data, today));
  const debt = invoiceDebt(data, today);
  return {
    em_contas: emContas,
    ...freeAfterInvoices(emContas, debt.abertas, debt.fechadas_a_pagar),
    ...debt,
  };
};
