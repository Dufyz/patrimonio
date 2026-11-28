import { investmentBook as book } from '@patrimonio/calc';
import { either } from '@patrimonio/shared';

import type { UnitOfWork } from '../../interfaces/unit-of-work.js';

export type InvestmentBookDeps = {
  readonly unitOfWork: UnitOfWork;
  readonly clock: { readonly today: () => string };
};

export type InvestmentBookQuery = {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly filters: {
    readonly kinds?:
      readonly ('APORTE' | 'RESGATE' | 'PROVENTO' | 'EVENTO')[] | undefined;
    readonly portfolios?: readonly string[] | undefined;
    readonly assets?: readonly string[] | undefined;
    readonly classes?: readonly string[] | undefined;
    readonly q?: string | undefined;
  };
  readonly cursor?: string | undefined;
  readonly limit: number;
  readonly group?: 'dia' | 'tipo' | 'ativo' | 'carteira' | undefined;
};

/**
 * O livro de Investimentos: uma consulta às movimentações das carteiras, e filtro,
 * totais, grupos e página saem do motor. Os totais respeitam os filtros e não
 * dependem da página.
 */
export const listInvestmentBook = (deps: InvestmentBookDeps) =>
  either(async function* (query: InvestmentBookQuery) {
    const today = deps.clock.today();
    const range = {
      from: query.from ?? `${today.slice(0, 4)}-01-01`,
      to: query.to ?? today,
    };

    const loaded = yield* await deps.unitOfWork.run(async ({ ledger }) =>
      ledger.movements(range),
    );

    const rows = book.filterInvestments(book.investmentRows(loaded), {
      ...query.filters,
      range,
    });
    const page = book.paginateInvestments(rows, query.cursor, query.limit);

    const payload: unknown = {
      range,
      rows: page.rows,
      next_cursor: page.next_cursor,
      totals: book.investmentTotals(rows),
      count: rows.length,
      groups: query.group === undefined ? null : book.groupInvestments(rows, query.group),
    };
    return payload;
  });
