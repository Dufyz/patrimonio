import type { EffectResource, PreviewResponse } from '../api/ledger_write.js';
import type { EffectRow } from '../finance/domain/effects.js';
import { parseDecimal } from './decimal.js';
import { normalizeMoney } from './money_mask.js';

/**
 * LAN-09 · O rascunho do modal "Nova movimentação" de Finanças e o que dele vira pedido.
 *
 * Quatro tipos: receita, despesa, transferência e pagamento de fatura. Aporte,
 * resgate e provento são do livro de Investimentos e têm o formulário deles.
 * Trocar de tipo mantém os campos compatíveis (data, valor, conta, descrição) e
 * descarta só a categoria, que é de um tipo.
 */
export const MODAL_KINDS = [
  'RECEITA',
  'DESPESA',
  'TRANSFERENCIA',
  'PAGAMENTO_FATURA',
] as const;
export type ModalKind = (typeof MODAL_KINDS)[number];

/** A linha de contexto sob o título do modal, uma por tipo (prancha 07). */
export const MODAL_KIND_SUBTITLE: Readonly<Record<ModalKind, string>> = {
  RECEITA: 'Receita · entra em uma conta',
  DESPESA: 'Despesa · sai de uma conta ou cartão',
  TRANSFERENCIA: 'Transferência · conta → conta',
  PAGAMENTO_FATURA: 'Pagamento de fatura · conta → cartão',
};

export const MODAL_KIND_LABEL: Readonly<Record<ModalKind, string>> = {
  RECEITA: 'Receita',
  DESPESA: 'Despesa',
  TRANSFERENCIA: 'Transferência',
  PAGAMENTO_FATURA: 'Pagamento de fatura',
};

export type Draft = {
  readonly kind: ModalKind;
  readonly description: string;
  readonly date: string;
  readonly amount: string;
  readonly accountId: string;
  /** Só transferência: a conta de destino. */
  readonly toAccountId: string;
  /** Só pagamento de fatura: o cartão e o mês da fatura. */
  readonly cardId: string;
  readonly month: string;
  readonly categoryId: string;
  /** Receita e despesa: ainda não aconteceu (status previsto). */
  readonly planned: boolean;
  /** Receita e despesa: anotações livres, além da descrição. */
  readonly note: string;
  /** Receita e despesa: `accountId` é uma conta ou (só despesa) um cartão. */
  readonly sourceType: 'conta' | 'cartao';
  /** Despesa no cartão: número de parcelas, de 1 a 24. */
  readonly installments: string;
  /** Despesa: a segunda origem (`conta:<id>` ou `cartao:<id>`); vazio é não dividir. */
  readonly splitSource: string;
  /** O quanto sai da segunda origem; o resto sai da primeira. */
  readonly splitAmount: string;
  /** Receita e despesa novas: cria também o recorrente do mesmo item. */
  readonly repeat: boolean;
  /** Previsto que ainda não tem data (fica fora de período e de totais). */
  readonly undated: boolean;
};

/** A data guardada no previsto sem data (`UNDATED_DATE` do domínio). */
export const UNDATED_DATE = '9999-12-31';

export type DraftContext = {
  readonly accountId?: string | undefined;
  readonly cardId?: string | undefined;
  readonly invoice?: boolean | undefined;
};

/** O tipo inicial vem do contexto: fatura → pagamento; resto → despesa. */
export const initialKind = (context: DraftContext): ModalKind =>
  context.invoice === true ? 'PAGAMENTO_FATURA' : 'DESPESA';

export const newDraft = (
  today: string,
  context: DraftContext = {},
  kind: ModalKind = initialKind(context),
): Draft => ({
  kind,
  description: '',
  date: today,
  amount: '',
  accountId:
    context.accountId ??
    (context.cardId !== undefined && context.invoice !== true ? context.cardId : ''),
  toAccountId: '',
  cardId: context.cardId ?? '',
  month: '',
  categoryId: '',
  portfolioId: context.portfolioId ?? '',
  institutionId: '',
  asset: null,
  quantity: '',
  unitPrice: '',
  fees: '',
  linkExpense: false,
  payoutKind: 'dividend',
  recordDate: '',
  tax: '',
  eventKind: 'split',
  ratioFrom: '1',
  ratioTo: '2',
  recurringId: '',
  planned: false,
  note: '',
  sourceType:
    context.cardId !== undefined &&
    context.invoice !== true &&
    context.accountId === undefined
      ? 'cartao'
      : 'conta',
  installments: '1',
  repeat: false,
  undated: false,
});

export const switchKind = (draft: Draft, kind: ModalKind): Draft =>
  kind === draft.kind
    ? draft
    : {
        ...draft,
        kind,
        categoryId: '',
        toAccountId: '',
        cardId: '',
        month: '',
        // Só despesa sai de cartão; nos demais tipos a origem volta a ser conta.
        ...(kind !== 'DESPESA' && draft.sourceType === 'cartao'
          ? { sourceType: 'conta' as const, accountId: '' }
          : {}),
        installments: '1',
        repeat: isPlannable(kind) ? draft.repeat : false,
        undated: isPlannable(kind) ? draft.undated : false,
      };

export type DraftErrors = Partial<Record<keyof Draft, string>>;

/**
 * Receita e despesa têm previsto explícito (com "Lançar"). Transferência e
 * pagamento de fatura aceitam data futura também: ficam previstos até o dia.
 */
export const isPlannable = (kind: ModalKind): boolean =>
  kind === 'RECEITA' || kind === 'DESPESA';

export const validateDraft = (draft: Draft): DraftErrors => {
  const errors: DraftErrors = {};
  const transfer = draft.kind === 'TRANSFERENCIA';
  const payment = draft.kind === 'PAGAMENTO_FATURA';
  if (!transfer && !payment && draft.description.trim() === '') {
    errors.description = 'Informe a descrição.';
  }
  if (draft.undated && isPlannable(draft.kind)) {
    if (draft.sourceType === 'cartao') {
      errors.undated = 'Sem data só sai de uma conta: no cartão a data decide a fatura.';
    }
    if (draft.repeat) errors.undated = 'Recorrente precisa de data: escolha o dia.';
  } else if (draft.date === '') errors.date = 'Informe a data.';
  const amount = parseDecimal(decimal(draft.amount));
  if (
    amount === null ||
    amount.negative ||
    /^0*$/.test(amount.integer + amount.fraction)
  ) {
    errors.amount = 'Informe um valor maior que zero.';
  }
  if (draft.accountId === '') {
    errors.accountId = transfer ? 'Escolha a conta de origem.' : 'Escolha a conta.';
  }
  if (transfer) {
    if (draft.toAccountId === '') errors.toAccountId = 'Escolha a conta de destino.';
    else if (draft.toAccountId === draft.accountId) {
      errors.toAccountId = 'Origem e destino precisam ser contas diferentes.';
    }
  } else if (payment) {
    if (draft.cardId === '') errors.cardId = 'Escolha o cartão.';
    else if (draft.month === '') errors.cardId = 'Esse cartão não tem fatura a pagar.';
  } else if (draft.categoryId === '') errors.categoryId = 'Escolha a categoria.';
  if (draft.kind === 'DESPESA') {
    const count = Number(draft.installments);
    if (!Number.isInteger(count) || count < 1 || count > 24) {
      errors.installments = 'De 1 a 24 parcelas.';
    } else if (count > 1 && (draft.sourceType !== 'cartao' || draft.splitSource !== '')) {
      errors.installments = 'Só compra no cartão, de uma origem, é parcelada.';
    }
    if (draft.splitSource !== '') {
      if (draft.splitSource === `${draft.sourceType}:${draft.accountId}`) {
        errors.splitSource = 'A segunda origem precisa ser outra.';
      } else if (!positive(draft.splitAmount)) {
        errors.splitAmount = 'Informe quanto sai da segunda origem.';
      } else if (
        positive(draft.amount) &&
        compareDecimal(decimal(draft.splitAmount), decimal(draft.amount)) >= 0
      ) {
        errors.splitAmount = 'A parte tem de ser menor que o valor total.';
      }
    }
  }
  return errors;
};

/** `conta:<id>` ou `cartao:<id>` → a origem do contrato. */
export const decodeSource = (
  value: string,
): { readonly source_type: 'conta' | 'cartao'; readonly source_id: string } => {
  const [type, id] = value.split(':');
  return { source_type: type === 'cartao' ? 'cartao' : 'conta', source_id: id ?? '' };
};

/** A origem do pagamento: uma só, com o valor todo. */
const paymentsOf = (draft: Draft): readonly Record<string, string>[] => [
  { source_type: draft.sourceType, source_id: draft.accountId },
];

export const isValid = (errors: DraftErrors): boolean => Object.keys(errors).length === 0;

/** `1.500,00` (máscara) ou `1500,5` viram `1500.00`/`1500.5`; `121.10` fica como está. */
const decimal = (value: string): string => normalizeMoney(value);

export type EntryRequest = {
  readonly path: string;
  readonly body: unknown;
};

export const toRequest = (draft: Draft): EntryRequest =>
  draft.kind === 'PAGAMENTO_FATURA'
    ? {
        path: `/api/finance/cards/${draft.cardId}/invoices/${draft.month}/payments`,
        body: {
          account_id: draft.accountId,
          date: draft.date,
          amount: decimal(draft.amount),
        },
      }
    : draft.kind === 'TRANSFERENCIA'
      ? {
          path: '/api/finance/transfers',
          body: {
            from_account_id: draft.accountId,
            to_account_id: draft.toAccountId,
            amount: decimal(draft.amount),
            date: draft.date,
            note: draft.description.trim() === '' ? null : draft.description.trim(),
          },
        }
      : {
          path: '/api/finance/entries',
          body: {
            kind: draft.kind === 'RECEITA' ? 'receita' : 'despesa',
            description: draft.description.trim(),
            date: draft.undated ? UNDATED_DATE : draft.date,
            category_id: draft.categoryId,
            amount: decimal(draft.amount),
            payments: paymentsOf(draft),
            ...(draft.kind === 'DESPESA' && Number(draft.installments) > 1
              ? { installments: Number(draft.installments) }
              : {}),
            // A situação vem da data: depois de hoje (ou sem data) é previsto.
            status: draft.planned || draft.undated ? 'prevista' : 'lancada',
            ...(draft.note.trim() === '' ? { note: null } : { note: draft.note.trim() }),
          },
        };

const cents = (value: string): number => {
  const parts = parseDecimal(value);
  if (parts === null) return 0;
  const frac = `${parts.fraction}00`.slice(0, 2);
  const total = Number(parts.integer) * 100 + Number(frac);
  return parts.negative ? -total : total;
};

/** Em contas, total devido e Livre após faturas: só quando a movimentação os move. */
const wealthRows = (effect: EffectResource): readonly EffectRow[] => {
  const w = effect.wealth;
  if (w === undefined) return [];
  const rows: [string, { before: string; after: string }][] = [
    ['Em contas', w.em_contas],
    ['Total devido', w.total_devido],
    ['Livre após faturas', w.livre],
    ['Falta para as faturas', w.falta],
  ];
  return rows
    .filter(([, v]) => v.before !== v.after)
    .map(([label, v]) => ({ label, before: cents(v.before), after: cents(v.after) }));
};

/** As linhas do bloco "Efeito" a partir do preview do servidor. */
const MONTHS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

/** `2026-12` → `dez/26`, como as pranchas escrevem o mês. */
const monthLabel = (month: string): string =>
  /^\d{4}-\d{2}$/.test(month)
    ? `${MONTHS[Number(month.slice(5, 7)) - 1] ?? month.slice(5, 7)}/${month.slice(2, 4)}`
    : month;

export const effectRows = (effect: EffectResource): readonly EffectRow[] => [
  ...effect.accounts.map((a) => ({
    label: `Saldo · ${a.name}`,
    before: cents(a.before),
    after: cents(a.after),
  })),
  ...(effect.invoices ?? []).map((i) => ({
    label: `Fatura · ${i.name} · ${monthLabel(i.month)}`,
    before: cents(i.before),
    after: cents(i.after),
  })),
  ...wealthRows(effect),
  ...effect.months.flatMap((m) => [
    {
      label: `Receitas · ${monthLabel(m.month)}`,
      before: cents(m.receitas_before),
      after: cents(m.receitas_after),
    },
    {
      label: `Despesas · ${monthLabel(m.month)}`,
      before: cents(m.despesas_before),
      after: cents(m.despesas_after),
    },
  ]),
];

/** O bloco "Efeito" de qualquer preview: conta, fatura, mês e o que a movimentação move. */
export const previewRows = (
  response: PreviewResponse,
  _accountName?: (id: string) => string | null,
): readonly EffectRow[] =>
  response.effect === undefined ? [] : effectRows(response.effect);

/** O corpo de uma receita ou despesa lançada, como o livro o devolve em `entry`. */
export type EditableEntry = {
  readonly kind: string;
  readonly description: string;
  readonly date: string;
  readonly category_id: string;
  readonly amount: string;
  readonly payments: readonly {
    readonly source_type: string;
    readonly source_id: string;
    readonly amount?: string | undefined;
  }[];
  readonly status?: string | undefined;
  readonly note?: string | null | undefined;
};

/** A transferência que já existe, para editar (as duas pernas mudam juntas). */
export type EditableTransfer = {
  readonly from_account_id: string;
  readonly to_account_id: string;
  readonly amount: string;
  readonly date: string;
  readonly note?: string | null | undefined;
};

export const draftFromTransfer = (today: string, transfer: EditableTransfer): Draft => ({
  ...newDraft(today, {}, 'TRANSFERENCIA'),
  accountId: transfer.from_account_id,
  toAccountId: transfer.to_account_id,
  amount: transfer.amount.replace('.', ','),
  date: transfer.date,
  description: transfer.note ?? '',
});

/** LAN-07 · O rascunho de edição: o tipo e os campos da movimentação que já existe. */
export const draftFromEntry = (today: string, entry: EditableEntry): Draft => {
  const [main] = entry.payments;
  const undated = entry.date === UNDATED_DATE;
  return {
    ...newDraft(today, {}, entry.kind === 'receita' ? 'RECEITA' : 'DESPESA'),
    description: entry.description,
    date: undated ? '' : entry.date,
    undated,
    amount: entry.amount.replace('.', ','),
    categoryId: entry.category_id,
    sourceType: main?.source_type === 'cartao' ? 'cartao' : 'conta',
    accountId: main?.source_id ?? '',
    // Editar decide pela data: um previsto vencido salvo como está vira lançado.
    planned: undated || entry.date > today,
    note: entry.note ?? '',
  };
};
