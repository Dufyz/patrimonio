import type {
  InvestmentGroupResource,
  InvestmentGrouping,
  InvestmentKind,
  InvestmentRowResource,
} from '../api/investment_book.js';

/**
 * INV-03 · O que a tela Movimentações de Investimentos decide sobre as linhas do
 * livro. Nenhuma conta aqui: o dinheiro que sai de uma conta para um aporte é uma
 * despesa de Finanças, sem vínculo com a movimentação (RN-V6).
 */
export const KIND_LABEL: Readonly<Record<InvestmentKind, string>> = {
  APORTE: 'Aporte',
  RESGATE: 'Resgate',
  PROVENTO: 'Provento',
  EVENTO: 'Evento',
};

export const KIND_ORDER: readonly InvestmentKind[] = [
  'APORTE',
  'RESGATE',
  'PROVENTO',
  'EVENTO',
];

const SECTION_LABEL: Readonly<Record<InvestmentKind, string>> = {
  APORTE: 'Aportes',
  RESGATE: 'Resgates',
  PROVENTO: 'Proventos',
  EVENTO: 'Eventos',
};

export const GROUPINGS: readonly InvestmentGrouping[] = [
  'dia',
  'tipo',
  'ativo',
  'carteira',
];

export const GROUPING_LABEL: Readonly<Record<InvestmentGrouping, string>> = {
  dia: 'Dia',
  tipo: 'Tipo',
  ativo: 'Ativo',
  carteira: 'Carteira',
};

/** O valor entra na carteira (aporte) ou sai dela (resgate); provento é rendimento. */
export const signOf = (kind: InvestmentKind): '+' | '-' | '' =>
  kind === 'RESGATE' || kind === 'PROVENTO' ? '+' : '';

const isZero = (value: string): boolean => /^[+-]?0+(\.0+)?$/.test(value);

type DetailFormat = {
  readonly money: (value: string) => string;
  readonly quantity: (value: string) => string;
};

/**
 * "80 × R$ 32,40 + taxas R$ 0,80 · PM R$ 30,10 → R$ 31,05". Provento não tem
 * quantidade nem preço; evento mostra o que a custódia fez com a quantidade.
 */
export const detailOf = (
  row: InvestmentRowResource,
  fmt: DetailFormat,
): string | null => {
  if (row.kind === 'PROVENTO' || row.kind === 'EVENTO') return null;
  const parts = [`${fmt.quantity(row.quantity)} × ${fmt.money(row.unit_price)}`];
  if (!isZero(row.fees)) parts.push(`+ taxas ${fmt.money(row.fees)}`);
  const head = parts.join(' ');
  if (
    row.kind === 'APORTE' &&
    row.avg_price_before !== null &&
    row.avg_price_after !== null
  ) {
    return `${head} · PM ${fmt.money(row.avg_price_before)} → ${fmt.money(row.avg_price_after)}`;
  }
  return head;
};

/** O rótulo de cada seção, no agrupamento escolhido. */
export const sectionLabel = (
  group: InvestmentGroupResource,
  by: InvestmentGrouping,
  dayLabel: (date: string) => string,
): string =>
  by === 'tipo'
    ? (SECTION_LABEL[group.key as InvestmentKind] ?? group.label)
    : by === 'dia'
      ? dayLabel(group.key)
      : group.label;

export const sortedGroups = (
  groups: readonly InvestmentGroupResource[],
  by: InvestmentGrouping,
): readonly InvestmentGroupResource[] =>
  by === 'tipo'
    ? [...groups].sort(
        (a, b) =>
          KIND_ORDER.indexOf(a.key as InvestmentKind) -
          KIND_ORDER.indexOf(b.key as InvestmentKind),
      )
    : groups;

const EXPORT_HEADER = [
  'Data',
  'Descrição',
  'Tipo',
  'Carteira',
  'Ativo',
  'Quantidade',
  'Preço',
  'Taxas',
  'Valor',
] as const;

/** Números sem moeda e com ponto decimal. */
export const exportRows = (
  rows: readonly InvestmentRowResource[],
): readonly (readonly string[])[] => [
  [...EXPORT_HEADER],
  ...rows.map((row) => [
    row.date,
    row.description,
    KIND_LABEL[row.kind],
    row.portfolio_name,
    row.asset_name,
    row.quantity,
    row.unit_price,
    row.fees,
    row.amount ?? '',
  ]),
];
