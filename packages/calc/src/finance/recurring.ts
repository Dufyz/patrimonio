import type {
  FinEntry,
  FinMovement,
  FinPayment,
  FinRecurring,
  FinSnapshot,
  FinSource,
} from '@patrimonio/domain';
import type { Decimal } from 'decimal.js';

import { invoiceKeyOf } from './cards.js';
import { compareDates, dateInMonth, monthKey, shiftMonthKey } from './dates.js';
import { findAccount, findCard } from './lookup.js';
import { transferLegs } from './transfers.js';
import { dec, money } from './money.js';

/**
 * Recorrentes e os previstos que eles geram (RN-10 a RN-15). Tudo puro: recebe o
 * snapshot e o "hoje" e devolve o snapshot novo. `syncRecurring` é idempotente —
 * a rotina diária e a tela podem rodá-lo quantas vezes quiserem e o resultado
 * para o mesmo dia é o mesmo.
 */

/** Uma parte de pagamento, com a fatura gravada quando a origem é cartão. */
export const makePayment = (
  data: FinSnapshot,
  source: FinSource,
  amount: Decimal,
  date: string,
): FinPayment => {
  const card = source.type === 'cartao' ? findCard(data, source.id) : undefined;
  return {
    source_type: source.type,
    source_id: source.id,
    amount: money(amount),
    invoice_month: card === undefined ? null : invoiceKeyOf(card, date),
  };
};

/** O pagamento do recorrente: uma origem só, com o valor todo. */
export const recurringPayments = (
  data: FinSnapshot,
  recurring: FinRecurring,
  amount: Decimal,
  date: string,
): readonly FinPayment[] => [makePayment(data, recurring.source, amount, date)];

const plannedEntry = (
  data: FinSnapshot,
  recurring: FinRecurring,
  month: string,
  id: string,
): FinEntry => {
  const date = dateInMonth(month, recurring.day);
  return {
    id,
    kind: recurring.kind as FinEntry['kind'],
    description: recurring.name,
    date,
    category_id: recurring.category_id as string,
    amount: recurring.amount,
    status: 'prevista',
    recurring_id: recurring.id,
    installment: null,
    note: recurring.note ?? null,
    payments: recurringPayments(data, recurring, dec(recurring.amount), date),
    version: 1,
  };
};

export const isTransferRecurring = (recurring: FinRecurring): boolean =>
  recurring.kind === 'transferencia';

/**
 * A transferência do mês de um recorrente de transferência. Não tem situação
 * gravada: com data futura é prevista e conta no saldo no dia, sozinha.
 */
const plannedTransfer = (
  data: FinSnapshot,
  recurring: FinRecurring,
  month: string,
  newId: () => string,
): readonly FinMovement[] => {
  const to = recurring.to_account_id ?? null;
  const from = findAccount(data, recurring.source.id);
  const into = to === null ? undefined : findAccount(data, to);
  if (from === undefined || into === undefined || from.archived || into.archived)
    return [];
  return transferLegs(
    data,
    {
      from_account_id: from.id,
      to_account_id: into.id,
      amount: recurring.amount,
      date: dateInMonth(month, recurring.day),
      note: recurring.note ?? null,
    },
    newId(),
    [newId(), newId()],
    { id: recurring.id, name: recurring.name },
  );
};

/** A transferência ainda por acontecer: data depois de hoje. */
const isPendingMove = (movement: FinMovement, recurringId: string, today: string) =>
  movement.recurring_id === recurringId && compareDates(movement.date, today) > 0;

/**
 * Gera o previsto do mês corrente para cada recorrente ativo que ainda não tem
 * lançamento nele e não foi pulado, e — no modo automático — lança na data o que
 * já venceu (RN-11). Previsto manual vencido continua previsto (RN-13). O
 * recorrente de transferência gera a transferência do mês.
 */
export const syncRecurring = (
  data: FinSnapshot,
  today: string,
  newId: () => string,
): FinSnapshot => {
  const month = monthKey(today);
  const have = new Set([
    ...data.entries
      .filter((entry) => entry.recurring_id !== null && monthKey(entry.date) === month)
      .map((entry) => entry.recurring_id),
    ...data.movements
      .filter((m) => m.recurring_id != null && monthKey(m.date) === month)
      .map((m) => m.recurring_id),
  ]);
  const skipped = new Set(data.skips.map((skip) => `${skip.recurring_id}:${skip.month}`));

  const due = data.recurrings.filter(
    (recurring) =>
      recurring.active &&
      !have.has(recurring.id) &&
      !skipped.has(`${recurring.id}:${month}`),
  );
  const generated = due
    .filter((recurring) => !isTransferRecurring(recurring))
    .map((recurring) => plannedEntry(data, recurring, today, newId()));
  const moved = due
    .filter(isTransferRecurring)
    .flatMap((recurring) => plannedTransfer(data, recurring, today, newId));

  const automatic = new Set(
    data.recurrings
      .filter((recurring) => recurring.mode === 'automatico')
      .map((r) => r.id),
  );

  let changed = generated.length > 0 || moved.length > 0;
  const entries = [...data.entries, ...generated].map((entry) => {
    if (
      entry.status === 'prevista' &&
      entry.recurring_id !== null &&
      automatic.has(entry.recurring_id) &&
      compareDates(entry.date, today) <= 0
    ) {
      changed = true;
      return { ...entry, status: 'lancada' as const };
    }
    return entry;
  });

  return changed ? { ...data, entries, movements: [...data.movements, ...moved] } : data;
};

/** O id dos previstos projetados: não existem no banco, só no cálculo. */
export const PROJECTED_PREFIX = 'proj:';
export const isProjectedId = (id: string): boolean => id.startsWith(PROJECTED_PREFIX);

/**
 * Os previstos que os recorrentes ainda vão gerar, do mês corrente até `upTo`,
 * sem gravar nada: o banco só ganha o previsto de um mês quando o mês começa
 * (`syncRecurring`). Serve à projeção (saldo previsto, extrato previsto, gráfico
 * e próximo previsto), para o mês seguinte não aparecer vazio. Mês que já tem o
 * lançamento ou a transferência do recorrente, ou que foi pulado, fica de fora —
 * o mês corrente só entra aqui se a rotina do dia ainda não o gerou.
 */
export const withProjectedRecurrings = (
  data: FinSnapshot,
  today: string,
  upTo: string,
): FinSnapshot => {
  const last = monthKey(upTo);
  const first = monthKey(today);
  if (last < first) return data;

  const have = new Set([
    ...data.entries
      .filter((entry) => entry.recurring_id !== null)
      .map((entry) => `${entry.recurring_id}:${monthKey(entry.date)}`),
    ...data.movements
      .filter((m) => m.recurring_id != null)
      .map((m) => `${m.recurring_id}:${monthKey(m.date)}`),
    ...data.skips.map((skip) => `${skip.recurring_id}:${skip.month}`),
  ]);

  const entries: FinEntry[] = [];
  const movements: FinMovement[] = [];
  for (const recurring of data.recurrings) {
    if (!recurring.active) continue;
    for (let month = first; month <= last; month = shiftMonthKey(month, 1)) {
      if (have.has(`${recurring.id}:${month}`)) continue;
      const date = dateInMonth(`${month}-01`, recurring.day);
      if (compareDates(date, upTo) > 0) continue;
      const id = `${PROJECTED_PREFIX}${recurring.id}:${month}`;
      if (isTransferRecurring(recurring)) {
        let leg = 0;
        movements.push(
          ...plannedTransfer(data, recurring, date, () =>
            leg++ === 0 ? id : `${id}:${leg === 2 ? 'saida' : 'entrada'}`,
          ),
        );
      } else {
        entries.push(plannedEntry(data, recurring, date, id));
      }
    }
  }
  return entries.length === 0 && movements.length === 0
    ? data
    : {
        ...data,
        entries: [...data.entries, ...entries],
        movements: [...data.movements, ...movements],
      };
};

const isPendingOf = (entry: FinEntry, recurringId: string): boolean =>
  entry.recurring_id === recurringId && entry.status === 'prevista';

/**
 * RN-15: aplica o cadastro aos previstos pendentes, e só a eles. Na
 * transferência, pendente é a que ainda não aconteceu (data depois de hoje).
 * Se o tipo mudou entre transferência e receita/despesa, o pendente do tipo
 * antigo sai; `syncRecurring` gera o do tipo novo.
 */
export const refreshPending = (
  data: FinSnapshot,
  recurring: FinRecurring,
  today: string,
): FinSnapshot => {
  if (isTransferRecurring(recurring)) {
    const stale = data.entries.some((entry) => isPendingOf(entry, recurring.id));
    if (stale) {
      data = {
        ...data,
        entries: data.entries.filter((entry) => !isPendingOf(entry, recurring.id)),
      };
    }
    const pending = data.movements.filter(
      (m) => isPendingMove(m, recurring.id, today) && m.kind === 'transferencia_saida',
    );
    let movements = data.movements;
    for (const out of pending) {
      const into = data.movements.find(
        (m) => m.transfer_id === out.transfer_id && m.id !== out.id,
      );
      if (into === undefined || out.transfer_id === null) continue;
      const [nextOut, nextIn] = transferLegs(
        data,
        {
          from_account_id: recurring.source.id,
          to_account_id: recurring.to_account_id as string,
          amount: recurring.amount,
          date: dateInMonth(out.date, recurring.day),
          note: recurring.note ?? null,
        },
        out.transfer_id,
        [out.id, into.id],
        { id: recurring.id, name: recurring.name },
      );
      movements = movements.map((m) =>
        m.id === out.id ? nextOut : m.id === into.id ? nextIn : m,
      );
    }
    return movements === data.movements ? data : { ...data, movements };
  }
  if (data.movements.some((m) => isPendingMove(m, recurring.id, today))) {
    data = {
      ...data,
      movements: data.movements.filter((m) => !isPendingMove(m, recurring.id, today)),
    };
  }
  return {
    ...data,
    entries: data.entries.map((entry) => {
      if (!isPendingOf(entry, recurring.id)) return entry;
      const date = dateInMonth(entry.date, recurring.day);
      return {
        ...entry,
        kind: recurring.kind as FinEntry['kind'],
        description: recurring.name,
        category_id: recurring.category_id as string,
        amount: recurring.amount,
        date,
        payments: recurringPayments(data, recurring, dec(recurring.amount), date),
      };
    }),
  };
};

/** Quais previstos pendentes a edição do recorrente alteraria, com valor antes e depois. */
export type PendingChange = {
  readonly entry_id: string;
  readonly date_before: string;
  readonly date_after: string;
  readonly amount_before: string;
  readonly amount_after: string;
};

export const pendingChanges = (
  before: FinSnapshot,
  after: FinSnapshot,
  recurringId: string,
  today: string,
): readonly PendingChange[] =>
  [
    ...before.entries.filter((entry) => isPendingOf(entry, recurringId)),
    // Da transferência, a perna de saída representa as duas; o valor vai sem sinal.
    ...before.movements
      .filter(
        (m) => isPendingMove(m, recurringId, today) && m.kind === 'transferencia_saida',
      )
      .map((m) => ({ id: m.id, date: m.date, amount: money(dec(m.amount).abs()) })),
  ]
    .map((entry) => {
      const next =
        after.entries.find((candidate) => candidate.id === entry.id) ??
        after.movements
          .filter((m) => m.id === entry.id)
          .map((m) => ({
            id: m.id,
            date: m.date,
            amount: money(dec(m.amount).abs()),
          }))[0];
      return { entry, next };
    })
    .flatMap(({ entry, next }) => {
      if (next === undefined) {
        return [
          {
            entry_id: entry.id,
            date_before: entry.date,
            date_after: entry.date,
            amount_before: entry.amount,
            amount_after: '0.00',
          },
        ];
      }
      return next.amount !== entry.amount || next.date !== entry.date
        ? [
            {
              entry_id: entry.id,
              date_before: entry.date,
              date_after: next.date,
              amount_before: entry.amount,
              amount_after: next.amount,
            },
          ]
        : [];
    });

/**
 * RN-14: ao desativar, os previstos pendentes do mês corrente em diante saem; ao
 * reativar, o do mês é gerado de novo.
 */
export const applyActiveEffects = (
  data: FinSnapshot,
  recurring: FinRecurring,
  today: string,
  newId: () => string,
): FinSnapshot => {
  if (recurring.active) return syncRecurring(data, today, newId);
  const month = monthKey(today);
  return {
    ...data,
    entries: data.entries.filter(
      (entry) => !(isPendingOf(entry, recurring.id) && monthKey(entry.date) >= month),
    ),
    movements: data.movements.filter((m) => !isPendingMove(m, recurring.id, today)),
  };
};

/** Pular um mês: grava o pulo e remove o previsto pendente daquele mês. */
export const skipMonth = (
  data: FinSnapshot,
  recurringId: string,
  month: string,
  today: string,
): FinSnapshot => ({
  ...data,
  skips: data.skips.some((s) => s.recurring_id === recurringId && s.month === month)
    ? data.skips
    : [...data.skips, { recurring_id: recurringId, month }],
  entries: data.entries.filter(
    (entry) => !(isPendingOf(entry, recurringId) && monthKey(entry.date) === month),
  ),
  movements: data.movements.filter(
    (m) => !(isPendingMove(m, recurringId, today) && monthKey(m.date) === month),
  ),
});

/** RN-15: excluir remove os previstos pendentes e mantém os lançados (o vínculo é desfeito no banco). */
export const removeRecurring = (
  data: FinSnapshot,
  recurringId: string,
  today: string,
): FinSnapshot => ({
  ...data,
  recurrings: data.recurrings.filter((recurring) => recurring.id !== recurringId),
  skips: data.skips.filter((skip) => skip.recurring_id !== recurringId),
  entries: data.entries
    .filter((entry) => !isPendingOf(entry, recurringId))
    .map((entry) =>
      entry.recurring_id === recurringId ? { ...entry, recurring_id: null } : entry,
    ),
  movements: data.movements
    .filter((m) => !isPendingMove(m, recurringId, today))
    .map((m) => (m.recurring_id === recurringId ? { ...m, recurring_id: null } : m)),
});

/**
 * A próxima data em que o recorrente gera previsto: a deste mês se ainda não
 * foi lançada nem pulada (e ainda não passou), senão a do mês
 * seguinte. Pausado não tem próxima.
 */
export const nextOccurrence = (
  data: FinSnapshot,
  recurring: FinRecurring,
  today: string,
): string | null => {
  if (!recurring.active) return null;
  const month = monthKey(today);
  const skipped = new Set(data.skips.map((skip) => `${skip.recurring_id}:${skip.month}`));
  const inMonth = [
    ...data.entries.filter(
      (entry) => entry.recurring_id === recurring.id && monthKey(entry.date) === month,
    ),
    // A transferência ainda por acontecer conta como prevista.
    ...data.movements
      .filter(
        (m) =>
          m.recurring_id === recurring.id &&
          m.kind === 'transferencia_saida' &&
          monthKey(m.date) === month,
      )
      .map((m) => ({
        date: m.date,
        status: compareDates(m.date, today) > 0 ? 'prevista' : 'lancada',
      })),
  ];

  if (!skipped.has(`${recurring.id}:${month}`)) {
    const pending = inMonth.find((entry) => entry.status === 'prevista');
    if (pending !== undefined) return pending.date;
    if (inMonth.length === 0) {
      const date = dateInMonth(`${month}-01`, recurring.day);
      if (compareDates(date, today) >= 0) return date;
    }
  }
  return dateInMonth(`${shiftMonthKey(month, 1)}-01`, recurring.day);
};

export type RecurringsSummary = {
  readonly receitas: string;
  readonly despesas: string;
};

const sumOf = (items: readonly FinRecurring[]): Decimal =>
  items.reduce((total, item) => total.plus(item.amount), dec('0'));

export const recurringsSummary = (data: FinSnapshot): RecurringsSummary => {
  const active = data.recurrings.filter((recurring) => recurring.active);
  const of = (kind: FinRecurring['kind']): Decimal =>
    sumOf(active.filter((recurring) => recurring.kind === kind));
  const receitas = of('receita');

  return {
    receitas: money(receitas),
    despesas: money(of('despesa')),
  };
};
