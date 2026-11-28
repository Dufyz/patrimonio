import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { fetchWholeInvestmentBook } from '../../api/investment_book.js';
import type {
  InvestmentBookResponse,
  InvestmentGrouping,
  InvestmentRowResource,
} from '../../api/investment_book.js';
import { deleteTransaction } from '../../api/transactions.js';
import { FlowPeriodControl } from '../../components/period_control.js';
import { PortfolioSelect } from '../../components/portfolio_select.js';
import { Panel } from '../../components/primitives.js';
import { Th, THead } from '../../components/table_parts.js';
import type { FilterField as BarField } from '../../components/filter_bar.js';
import {
  FilterBar,
  ToolbarIconButton,
  ToolbarSearch,
} from '../../components/filter_bar.js';
import { useEntry } from '../../components/entry_provider.js';
import { AlertModal, Menu } from '../../components/overlay.js';
import { Icon } from '../../components/icon.js';
import { usePreferences } from '../../components/preferences.js';
import { useShortcuts } from '../../components/shortcuts.js';
import { useFinancePeriod } from '../../finance/components/period_provider.js';
import { EmptyPanel, PanelError } from '../../finance/components/states.js';
import { TableScreenSkeleton } from '../../finance/components/screen_skeletons.js';
import { ScreenHeader } from '../../finance/components/screen_header.js';
import { StatStrip } from '../../finance/components/stat_strip.js';
import { KindTag } from '../../finance/components/tags.js';
import { downloadCsv } from '../../finance/lib/csv.js';
import { formatRange } from '../../finance/lib/period.js';
import type { IsoDate } from '../../finance/lib/dates.js';
import { dayLabel } from '../../lib/ledger_book.js';
import { formatMoney, formatQuantity, MINUS } from '../../lib/format.js';
import {
  GROUPING_LABEL,
  GROUPINGS,
  KIND_LABEL,
  KIND_ORDER,
  detailOf,
  exportRows,
  sectionLabel,
  signOf,
  sortedGroups,
} from '../../lib/investment_book.js';
import { routes } from '../../lib/routes.js';
import { readGrouping, writeGrouping } from '../../lib/view_preferences.js';

/**
 * INV-03 · Movimentações: o livro de uma ou de todas as carteiras. Aporte,
 * resgate, provento e evento — nenhum deles tem conta: o dinheiro que saiu da
 * conta é uma despesa de Finanças, e esta tela não sabe disso.
 */
export const MovementsScreen = ({
  portfolioId,
  scopeLabel,
  onOpenAsset,
}: {
  readonly portfolioId: string | null;
  readonly scopeLabel: string;
  readonly onOpenAsset: (slug: string, portfolioId: string | null) => void;
}): React.ReactElement => {
  const { hidden } = usePreferences();
  const { range, setRange } = useFinancePeriod();
  const entry = useEntry();
  const entryVersion = entry.version;
  const [params, setParams] = useSearchParams();
  const tipo = (params.get('tipo') ?? '').split(',').filter((v) => v !== '');
  const q = params.get('q') ?? '';
  const setParam = (key: string, value: string): void => {
    const next = new URLSearchParams(params);
    if (value === '') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  const [grouping, setGrouping] = useState<InvestmentGrouping>(() =>
    readGrouping('movimentacoes', GROUPINGS, 'dia'),
  );
  const [book, setBook] = useState<InvestmentBookResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [deleting, setDeleting] = useState<InvestmentRowResource | null>(null);
  const [pending, setPending] = useState(false);
  const today = new Date().toISOString().slice(0, 10) as IsoDate;
  const shortcuts = useMemo(() => ({ filter: () => setFilterOpen((open) => !open) }), []);
  useShortcuts(shortcuts);

  const tipoKey = tipo.join(',');
  useEffect(() => {
    const controller = new AbortController();
    fetchWholeInvestmentBook(
      {
        from: range.from,
        to: range.to,
        ...(portfolioId === null ? {} : { carteira: [portfolioId] }),
        tipo: tipoKey === '' ? [] : tipoKey.split(','),
        q,
        groupBy: grouping,
      },
      controller.signal,
    )
      .then(setBook)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [range.from, range.to, portfolioId, tipoKey, q, grouping, reload, entryVersion]);

  const money = (value: string): string => formatMoney(value, { hidden }).text;
  const bare = (value: string): string => formatMoney(value, { hidden, bare: true }).text;
  const quantity = (value: string): string => formatQuantity(value).text;
  const holdings = portfolioId === null;

  if (failed) {
    return (
      <PanelError
        title="Não foi possível carregar as movimentações"
        onRetry={() => {
          setFailed(false);
          setReload((n) => n + 1);
        }}
      />
    );
  }
  if (book === null) {
    return <TableScreenSkeleton label="Carregando movimentações" stats={4} columns={6} />;
  }

  const { totals } = book;
  const filtered = tipo.length > 0 || q !== '';
  const sections = book.groups === null ? [] : sortedGroups(book.groups, grouping);

  const filterFields: readonly BarField[] = [
    {
      id: 'tipo',
      label: 'Tipo',
      icon: 'tag',
      options: KIND_ORDER.map((id) => ({ id, label: KIND_LABEL[id] })),
      selected: tipo,
      onChange: (next) => setParam('tipo', [...next].join(',')),
    },
  ];

  const renderRow = (row: InvestmentRowResource): React.ReactElement => {
    const sign = signOf(row.kind);
    const detail = detailOf(row, { money: bare, quantity });
    const amount =
      row.amount === null
        ? '—'
        : `${sign === '+' ? '+' : sign === '-' ? MINUS : ''}${bare(row.amount)}`;
    return (
      <tr key={row.id} className="group border-t border-line hover:bg-panel-2">
        <td className="px-3 py-[var(--row-pad)] font-medium">
          <span className="inline-flex items-center gap-3">
            {grouping === 'dia' ? null : (
              <span className="tabular w-10 shrink-0 font-normal text-ink-3">
                {`${row.date.slice(8, 10)}/${row.date.slice(5, 7)}`}
              </span>
            )}
            <button
              type="button"
              className="cursor-pointer text-left hover:underline"
              onClick={() => onOpenAsset(row.asset_id, row.portfolio_id)}
            >
              {row.description}
            </button>
          </span>
        </td>
        <td className="px-3 py-[var(--row-pad)] max-md:hidden">
          <KindTag kind={row.kind}>{KIND_LABEL[row.kind]}</KindTag>
        </td>
        <td className="px-3 py-[var(--row-pad)] text-ink-2 max-lg:hidden">
          {row.portfolio_name}
        </td>
        <td className="tabular px-3 py-[var(--row-pad)] text-ink-3 max-xl:hidden">
          {detail ?? ''}
        </td>
        <td
          className={`tabular px-3 py-[var(--row-pad)] text-right font-semibold ${
            row.kind === 'PROVENTO' ? 'text-positive' : ''
          }`}
        >
          {amount}
        </td>
        <td className="px-3 py-[var(--row-pad)] text-right">
          <Menu
            label={`Ações de ${row.description}`}
            items={[
              {
                id: 'edit',
                label: 'Editar',
                icon: <Icon name="pencil" />,
                onSelect: () => entry.openEdit(row.id, row.asset_name),
              },
              {
                id: 'open_asset',
                label: 'Abrir ativo',
                hint: row.asset_name,
                icon: <Icon name="trend" />,
                onSelect: () => onOpenAsset(row.asset_id, row.portfolio_id),
              },
              {
                id: 'delete',
                label: 'Excluir',
                icon: <Icon name="trash" />,
                destructive: true,
                onSelect: () => setDeleting(row),
              },
            ]}
          />
        </td>
      </tr>
    );
  };

  const noteOf = (g: (typeof sections)[number]): string => {
    const parts: string[] = [];
    if (g.totals.aportes !== '0' && !/^0+(\.0+)?$/.test(g.totals.aportes))
      parts.push(`aportes ${money(g.totals.aportes)}`);
    if (!/^0+(\.0+)?$/.test(g.totals.resgates))
      parts.push(`resgates ${money(g.totals.resgates)}`);
    if (!/^0+(\.0+)?$/.test(g.totals.proventos))
      parts.push(`proventos ${money(g.totals.proventos)}`);
    return `${g.count} ${g.count === 1 ? 'movimento' : 'movimentos'}${
      parts.length > 0 ? ` · ${parts.join(' · ')}` : ''
    }`;
  };

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader
        title="Movimentações"
        subtitle={`Investimentos · ${scopeLabel}`}
        extra={
          <PortfolioSelect
            portfolioId={portfolioId}
            pathFor={(target) => routes.portfolio(target, 'movimentacoes')}
          />
        }
        period={<FlowPeriodControl value={range} onChange={setRange} today={today} />}
        primary={{ label: 'Movimentação', onClick: () => entry.openEntry() }}
      />
      <StatStrip
        label="Resumo do período"
        cells={[
          { id: 'aportes', label: 'Aportes', value: money(totals.aportes) },
          { id: 'resgates', label: 'Resgates', value: money(totals.resgates) },
          {
            id: 'proventos',
            label: 'Proventos',
            value: <span className="text-positive">{money(totals.proventos)}</span>,
          },
          {
            id: 'eventos',
            label: 'Eventos',
            value: `${totals.eventos} ${totals.eventos === 1 ? 'evento' : 'eventos'}`,
            caption: 'desdobramentos, bonificações, subscrições',
          },
        ]}
      />
      <Panel className="overflow-visible">
        <FilterBar
          open={filterOpen}
          onOpenChange={setFilterOpen}
          search={
            <ToolbarSearch
              value={q}
              label="Buscar movimentação"
              placeholder="Buscar movimentação"
              onChange={(next) => setParam('q', next)}
            />
          }
          fields={filterFields}
          extraCount={q === '' ? 0 : 1}
          display={{
            groupBy: {
              label: 'Agrupar por',
              value: grouping,
              options: GROUPINGS.map((g) => ({ value: g, label: GROUPING_LABEL[g] })),
              onChange: (value) => {
                const next = value as InvestmentGrouping;
                writeGrouping('movimentacoes', next);
                setGrouping(next);
              },
            },
          }}
          actions={
            <ToolbarIconButton
              label="Exportar CSV"
              icon="download"
              onClick={() =>
                downloadCsv(
                  `movimentacoes-${range.from}_${range.to}.csv`,
                  exportRows(book.rows),
                )
              }
            />
          }
        />
        {book.rows.length === 0 ? (
          filtered ? (
            <EmptyPanel message="Nenhuma movimentação encontrada com esses filtros." />
          ) : (
            <EmptyPanel
              message="Nenhuma movimentação no período"
              actionLabel="Nova movimentação"
              onAction={() => entry.openEntry()}
            />
          )
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-cell whitespace-nowrap">
            <caption className="sr-only">Movimentações do período</caption>
            <THead>
              <Th>Descrição</Th>
              <Th className="max-md:hidden">Tipo</Th>
              <Th className="max-lg:hidden">{holdings ? 'Carteira' : 'Carteira'}</Th>
              <Th className="max-xl:hidden">Detalhe</Th>
              <Th align="right">Valor (R$)</Th>
              <Th align="right">
                <span className="sr-only">Ações</span>
              </Th>
            </THead>
            {sections.map((group) => (
              <tbody key={group.key}>
                <tr>
                  <th
                    scope="rowgroup"
                    colSpan={6}
                    className="border-t border-line bg-panel-2 px-4 py-2.5 text-left font-normal"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <strong className="font-semibold text-ink">
                        {sectionLabel(group, grouping, dayLabel)}
                      </strong>
                      <span className="tabular text-xs text-ink-3">{noteOf(group)}</span>
                    </span>
                  </th>
                </tr>
                {group.rows.map(renderRow)}
              </tbody>
            ))}
          </table>
        </div>
        {book.rows.length === 0 ? null : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[0.8125rem] text-ink-3">
            <span>
              {book.count} movimentos · {formatRange(range, today)}
            </span>
          </div>
        )}
      </Panel>
      <AlertModal
        open={deleting !== null}
        title={`Excluir "${deleting?.description ?? ''}"?`}
        message="A posição e o preço médio da carteira são refeitos sem esta movimentação."
        cancelLabel="Cancelar"
        confirmLabel="Excluir"
        pending={pending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting;
          if (target === null) return;
          setPending(true);
          deleteTransaction(target.id)
            .catch(() => undefined)
            .finally(() => {
              setPending(false);
              setDeleting(null);
              setReload((n) => n + 1);
            });
        }}
      />
    </div>
  );
};
