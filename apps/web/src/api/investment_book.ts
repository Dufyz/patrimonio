import { request } from './client.js';

/**
 * INV-03 · O livro de Investimentos: `GET /api/transactions/book`.
 *
 * Aporte, resgate, provento e evento das carteiras, sem conta e sem categoria.
 * Filtro, totais, grupos e página saem da `api` (quem filtra é quem soma).
 */
export type InvestmentKind = 'APORTE' | 'RESGATE' | 'PROVENTO' | 'EVENTO';

export type InvestmentRowResource = {
  readonly id: string;
  readonly kind: InvestmentKind;
  readonly date: string;
  readonly description: string;
  /** Sempre positivo; evento não tem valor. */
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

type InvestmentTotalsResource = {
  readonly aportes: string;
  readonly resgates: string;
  readonly proventos: string;
  readonly eventos: number;
  readonly count: number;
};

export type InvestmentGroupResource = {
  readonly key: string;
  readonly label: string;
  readonly totals: InvestmentTotalsResource;
  readonly count: number;
  readonly rows: readonly InvestmentRowResource[];
};

export type InvestmentBookResponse = {
  readonly range: { readonly from: string; readonly to: string };
  readonly rows: readonly InvestmentRowResource[];
  readonly next_cursor: string | null;
  readonly totals: InvestmentTotalsResource;
  readonly count: number;
  readonly groups: readonly InvestmentGroupResource[] | null;
};

export type InvestmentGrouping = 'dia' | 'tipo' | 'ativo' | 'carteira';

type InvestmentBookQuery = {
  readonly from?: string;
  readonly to?: string;
  readonly tipo?: readonly string[];
  readonly carteira?: readonly string[];
  readonly ativo?: readonly string[];
  readonly classe?: readonly string[];
  readonly q?: string;
  readonly groupBy?: InvestmentGrouping;
  readonly cursor?: string;
  readonly limit?: number;
};

const investmentBookSearch = (query: InvestmentBookQuery): URLSearchParams => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length > 0) params.set(key, value.join(','));
    } else if (value !== '') {
      params.set(key, String(value));
    }
  }
  return params;
};

const parse = {
  parse: (value: unknown): InvestmentBookResponse => {
    const body = value as Partial<InvestmentBookResponse> | null;
    if (
      body === null ||
      !Array.isArray(body.rows) ||
      body.totals === undefined ||
      body.range === undefined
    ) {
      throw new Error('Resposta do livro de Investimentos inválida.');
    }
    return body as InvestmentBookResponse;
  },
};

const fetchInvestmentBook = (
  query: InvestmentBookQuery,
  signal?: AbortSignal,
): Promise<InvestmentBookResponse> =>
  request(
    `/api/transactions/book?${investmentBookSearch(query).toString()}`,
    parse,
    signal === undefined ? {} : { signal },
  );

/**
 * O livro inteiro do período: segue o cursor até a última página. Totais e
 * grupos já vêm completos na primeira; só as linhas são paginadas.
 */
export const fetchWholeInvestmentBook = async (
  query: Omit<InvestmentBookQuery, 'cursor' | 'limit'>,
  signal?: AbortSignal,
): Promise<InvestmentBookResponse> => {
  const first = await fetchInvestmentBook({ ...query, limit: 200 }, signal);
  const rows = [...first.rows];
  let cursor = first.next_cursor;
  while (cursor !== null) {
    const page = await fetchInvestmentBook({ ...query, limit: 200, cursor }, signal);
    rows.push(...page.rows);
    cursor = page.next_cursor;
  }
  return { ...first, rows, next_cursor: null };
};
