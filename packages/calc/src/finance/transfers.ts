import type { FinMovement, FinSnapshot } from '@patrimonio/domain';
import { failure, success } from '@patrimonio/shared';
import type { Either } from '@patrimonio/shared';

import { isIsoDate } from './dates.js';
import { rule } from './errors.js';
import type { FinRuleError } from './errors.js';
import { findAccount } from './lookup.js';
import { dec, money } from './money.js';

/**
 * Transferir entre contas (RN-34). Duas pernas ligadas por `transfer_id`: debita a
 * origem e credita o destino, na mesma operação. Não é receita nem despesa, então
 * Lançamentos e categorias não mudam, e o total em contas também não — o dinheiro
 * só muda de lugar.
 */

export type TransferInput = {
  readonly from_account_id: string;
  readonly to_account_id: string;
  readonly amount: string;
  readonly date: string;
  readonly note?: string | null | undefined;
};

export const validateTransfer = (
  data: FinSnapshot,
  input: TransferInput,
): readonly FinRuleError[] => {
  const errors: FinRuleError[] = [];
  const from = findAccount(data, input.from_account_id);
  const to = findAccount(data, input.to_account_id);

  if (from === undefined || from.archived) {
    errors.push(
      rule('TRANSFER_SOURCE_INVALID', 'Escolha uma conta de origem ativa.', {
        field: 'from_account_id',
      }),
    );
  }
  if (to === undefined || to.archived) {
    errors.push(
      rule('TRANSFER_DESTINATION_INVALID', 'Escolha uma conta de destino ativa.', {
        field: 'to_account_id',
      }),
    );
  } else if (input.to_account_id === input.from_account_id) {
    errors.push(
      rule('TRANSFER_SAME_ACCOUNT', 'Origem e destino precisam ser contas diferentes.', {
        field: 'to_account_id',
      }),
    );
  }
  if (!/^\d+(\.\d{1,2})?$/.test(input.amount) || dec(input.amount).lte(0)) {
    errors.push(
      rule('TRANSFER_AMOUNT_INVALID', 'Informe um valor maior que zero.', {
        field: 'amount',
      }),
    );
  }
  // Data futura vale: a transferência fica prevista e só conta no saldo no dia.
  if (!isIsoDate(input.date)) {
    errors.push(rule('TRANSFER_DATE_INVALID', 'Informe a data.', { field: 'date' }));
  }
  return errors;
};

/** As duas pernas da transferência. Recorrente: o nome dele vira a descrição e o vínculo vai nas duas. */
export const transferLegs = (
  data: FinSnapshot,
  input: TransferInput,
  transferId: string,
  ids: readonly [string, string],
  recurring?: { readonly id: string; readonly name: string },
): readonly [FinMovement, FinMovement] => {
  const amount = dec(input.amount);
  const note = input.note?.trim() === '' ? null : (input.note?.trim() ?? null);
  const from = findAccount(data, input.from_account_id)?.name ?? input.from_account_id;
  const to = findAccount(data, input.to_account_id)?.name ?? input.to_account_id;
  const link = recurring === undefined ? {} : { recurring_id: recurring.id };
  return [
    {
      id: ids[0],
      date: input.date,
      account_id: input.from_account_id,
      kind: 'transferencia_saida',
      amount: money(amount.neg()),
      description: recurring?.name ?? `Transferência para ${to}`,
      note,
      transfer_id: transferId,
      ...link,
    },
    {
      id: ids[1],
      date: input.date,
      account_id: input.to_account_id,
      kind: 'transferencia_entrada',
      amount: money(amount),
      description: recurring?.name ?? `Transferência de ${from}`,
      note,
      transfer_id: transferId,
      ...link,
    },
  ];
};

export const createTransfer = (
  data: FinSnapshot,
  input: TransferInput,
  newId: () => string,
): Either<readonly FinRuleError[], { data: FinSnapshot; transfer_id: string }> => {
  const errors = validateTransfer(data, input);
  if (errors.length > 0) return failure(errors);

  const transferId = newId();
  const pair = transferLegs(data, input, transferId, [newId(), newId()]);
  return success({
    data: { ...data, movements: [...data.movements, ...pair] },
    transfer_id: transferId,
  });
};

/** Editar uma perna aplica-se às duas: as pernas são reescritas mantendo os ids. */
export const updateTransfer = (
  data: FinSnapshot,
  transferId: string,
  input: TransferInput,
): Either<readonly FinRuleError[], FinSnapshot> => {
  const existing = data.movements.filter(
    (movement) => movement.transfer_id === transferId,
  );
  const out = existing.find((movement) => movement.kind === 'transferencia_saida');
  const into = existing.find((movement) => movement.kind === 'transferencia_entrada');
  if (out === undefined || into === undefined) {
    return failure([
      rule('TRANSFER_NOT_FOUND', 'Transferência não encontrada.', { status: 404 }),
    ]);
  }
  const errors = validateTransfer(data, input);
  if (errors.length > 0) return failure(errors);

  // A transferência gerada por um recorrente continua dele depois de editada.
  const recurring =
    out.recurring_id == null
      ? undefined
      : data.recurrings.find((r) => r.id === out.recurring_id);
  const [nextOut, nextIn] = transferLegs(
    data,
    input,
    transferId,
    [out.id, into.id],
    recurring === undefined ? undefined : { id: recurring.id, name: out.description },
  );
  return success({
    ...data,
    movements: data.movements.map((movement) =>
      movement.id === out.id ? nextOut : movement.id === into.id ? nextIn : movement,
    ),
  });
};

/**
 * Excluir uma perna exclui as duas. Se veio de um recorrente, o mês fica pulado
 * para a transferência não ser gerada de novo (RN-06, como no lançamento).
 */
export const deleteTransfer = (data: FinSnapshot, transferId: string): FinSnapshot => {
  const linked = data.movements.find(
    (movement) => movement.transfer_id === transferId && movement.recurring_id != null,
  );
  const skip =
    linked === undefined
      ? null
      : { recurring_id: linked.recurring_id as string, month: linked.date.slice(0, 7) };
  const skipped =
    skip === null ||
    data.skips.some(
      (s) => s.recurring_id === skip.recurring_id && s.month === skip.month,
    );
  return {
    ...data,
    movements: data.movements.filter((movement) => movement.transfer_id !== transferId),
    skips: skipped || skip === null ? data.skips : [...data.skips, skip],
  };
};
