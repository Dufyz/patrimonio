import { Decimal } from 'decimal.js';

/**
 * O livro de Investimentos: aporte, resgate, provento e evento, lidos das
 * movimentações das carteiras. Não conhece contas, categorias nem Finanças: o
 * dinheiro que sai de uma conta para um aporte não tem vínculo com este livro.
 * Tudo é função pura sobre as linhas que o repositório entrega.
 */

export const INVESTMENT_KINDS = ['APORTE', 'RESGATE', 'PROVENTO', 'EVENTO'] as const;
export type InvestmentKind = (typeof INVESTMENT_KINDS)[number];

/** Uma movimentação de carteira como o repositório a entrega. */
export type InvestmentMovementRow = {
  readonly id: string;
  readonly kind: 'buy' | 'sell' | 'payout' | 'corporate_event';
  readonly date: string;
  readonly portfolio_id: string;
  readonly portfolio_name: string;
  readonly asset_id: string;
  readonly asset_name: string;
  /** Classe do ativo (ex.: `acoes`), para o filtro por classe. */
  readonly asset_class: string | null;
  readonly quantity: string;
  readonly unit_price: string;
  readonly fees: string;
  /** Aporte e resgate: quantidade × preço ± taxas; provento: valor líquido. */
  readonly net_amount: string;
  readonly payout_kind: string | null;
  readonly event_ratio_from: string | null;
  readonly event_ratio_to: string | null;
  /** Preço médio antes e depois do dia; nulo se o dia tem mais de um lançamento do ativo. */
  readonly avg_price_before?: string | null | undefined;
  readonly avg_price_after?: string | null | undefined;
};

export type InvestmentRow = {
  readonly id: string;
  readonly kind: InvestmentKind;
  readonly date: string;
  readonly description: string;
  /** Sempre positivo. Evento não tem valor. */
  readonly amount: string | null;
  readonly portfolio_id: string;
  readonly portfolio_name: string;
  readonly asset_id: string;
  readonly asset_name: string;
  readonly asset_class: string | null;
  readonly quantity: string;
  readonly unit_price: string;
  readonly fees: string;
  readonly avg_price_before: string | null;
  readonly avg_price_after: string | null;
};

const KIND_OF: Readonly<Record<InvestmentMovementRow['kind'], InvestmentKind>> = {
  buy: 'APORTE',
  sell: 'RESGATE',
  payout: 'PROVENTO',
  corporate_event: 'EVENTO',
};

const money = (value: Decimal): string => value.toDecimalPlaces(2).toFixed(2);

const describe = (row: InvestmentMovementRow): string => {
  switch (row.kind) {
    case 'buy':
      return `Aporte em ${row.asset_name}`;
    case 'sell':
      return `Resgate de ${row.asset_name}`;
    case 'payout': {
      const label =
        row.payout_kind === 'jcp'
          ? 'JCP'
          : row.payout_kind === 'interest'
            ? 'Juros'
            : row.payout_kind === 'income'
              ? 'Rendimento'
              : 'Dividendo';
      return `${label} de ${row.asset_name}`;
    }
    case 'corporate_event':
      return row.event_ratio_from === row.event_ratio_to
        ? `Custódia de ${row.asset_name}`
        : new Decimal(row.event_ratio_to ?? '1').gt(row.event_ratio_from ?? '1')
          ? `Desdobramento de ${row.asset_name}`
          : `Grupamento de ${row.asset_name}`;
  }
};

export const investmentRows = (
  rows: readonly InvestmentMovementRow[],
): readonly InvestmentRow[] =>
  rows.map((row) => {
    const kind = KIND_OF[row.kind];
    return {
      id: row.id,
      kind,
      date: row.date,
      description: describe(row),
      amount: kind === 'EVENTO' ? null : money(new Decimal(row.net_amount).abs()),
      portfolio_id: row.portfolio_id,
      portfolio_name: row.portfolio_name,
      asset_id: row.asset_id,
      asset_name: row.asset_name,
      asset_class: row.asset_class,
      quantity: row.quantity,
      unit_price: row.unit_price,
      fees: row.fees,
      avg_price_before: kind === 'APORTE' ? (row.avg_price_before ?? null) : null,
      avg_price_after: kind === 'APORTE' ? (row.avg_price_after ?? null) : null,
    };
  });

export type InvestmentFilters = {
  readonly range: { readonly from: string; readonly to: string };
  readonly kinds?: readonly InvestmentKind[] | undefined;
  readonly portfolios?: readonly string[] | undefined;
  readonly assets?: readonly string[] | undefined;
  readonly classes?: readonly string[] | undefined;
  readonly q?: string | undefined;
};

const has = (list: readonly string[] | undefined): list is readonly string[] =>
  list !== undefined && list.length > 0;

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Data mais nova primeiro; no mesmo dia, pelo id, de forma estável. */
export const byInvestmentOrder = (a: InvestmentRow, b: InvestmentRow): number =>
  a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

export const filterInvestments = (
  rows: readonly InvestmentRow[],
  filters: InvestmentFilters,
): readonly InvestmentRow[] => {
  const q = fold(filters.q?.trim() ?? '');
  // Evento só aparece quando o filtro de tipo o pede.
  const wantsEvents = filters.kinds?.includes('EVENTO') === true;
  return rows
    .filter((row) => {
      if (row.date < filters.range.from || row.date > filters.range.to) return false;
      if (row.kind === 'EVENTO' && !wantsEvents) return false;
      if (has(filters.kinds) && !filters.kinds.includes(row.kind)) return false;
      if (has(filters.portfolios) && !filters.portfolios.includes(row.portfolio_id))
        return false;
      if (has(filters.assets) && !filters.assets.includes(row.asset_id)) return false;
      if (has(filters.classes)) {
        if (row.asset_class === null || !filters.classes.includes(row.asset_class))
          return false;
      }
      if (
        q !== '' &&
        ![row.description, row.asset_name, row.portfolio_name].some((text) =>
          fold(text).includes(q),
        )
      ) {
        return false;
      }
      return true;
    })
    .toSorted(byInvestmentOrder);
};

export type InvestmentTotals = {
  readonly aportes: string;
  readonly resgates: string;
  readonly proventos: string;
  readonly eventos: number;
  readonly count: number;
};

/** Os totais do período, sobre as linhas já filtradas. */
export const investmentTotals = (rows: readonly InvestmentRow[]): InvestmentTotals => {
  const sum = (kind: InvestmentKind): string =>
    money(
      rows
        .filter((r) => r.kind === kind)
        .reduce((acc, r) => acc.plus(r.amount ?? '0'), new Decimal(0)),
    );
  return {
    aportes: sum('APORTE'),
    resgates: sum('RESGATE'),
    proventos: sum('PROVENTO'),
    eventos: rows.filter((r) => r.kind === 'EVENTO').length,
    count: rows.length,
  };
};

export type InvestmentGroupBy = 'dia' | 'tipo' | 'ativo' | 'carteira';

export type InvestmentGroup = {
  readonly key: string;
  readonly label: string;
  readonly totals: InvestmentTotals;
  readonly count: number;
  readonly rows: readonly InvestmentRow[];
};

export const groupInvestments = (
  rows: readonly InvestmentRow[],
  by: InvestmentGroupBy,
): readonly InvestmentGroup[] => {
  const keyOf = (row: InvestmentRow): { key: string; label: string } =>
    by === 'dia'
      ? { key: row.date, label: row.date }
      : by === 'tipo'
        ? { key: row.kind, label: row.kind }
        : by === 'ativo'
          ? { key: row.asset_id, label: row.asset_name }
          : { key: row.portfolio_id, label: row.portfolio_name };
  const groups = new Map<string, { label: string; rows: InvestmentRow[] }>();
  for (const row of rows) {
    const { key, label } = keyOf(row);
    const group = groups.get(key) ?? { label, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({
      key,
      label: group.label,
      totals: investmentTotals(group.rows),
      count: group.rows.length,
      rows: group.rows,
    }))
    .toSorted((a, b) =>
      by === 'dia' ? (a.key < b.key ? 1 : -1) : a.label.localeCompare(b.label, 'pt-BR'),
    );
};

export type InvestmentPage = {
  readonly rows: readonly InvestmentRow[];
  readonly next_cursor: string | null;
};

const encodeCursor = (row: InvestmentRow): string =>
  Buffer.from(`${row.date}|${row.id}`).toString('base64url');

/** Paginação por cursor sobre a lista já ordenada; os totais não dependem da página. */
export const paginateInvestments = (
  rows: readonly InvestmentRow[],
  cursor: string | undefined,
  limit: number,
): InvestmentPage => {
  let start = 0;
  if (cursor !== undefined) {
    const [date, id] = Buffer.from(cursor, 'base64url').toString().split('|');
    const found = rows.findIndex(
      (row) => byInvestmentOrder({ ...row, date: date ?? '', id: id ?? '' }, row) < 0,
    );
    start = found === -1 ? rows.length : found;
  }
  const page = rows.slice(start, start + limit);
  const last = page.at(-1);
  return {
    rows: page,
    next_cursor:
      start + limit < rows.length && last !== undefined ? encodeCursor(last) : null,
  };
};
