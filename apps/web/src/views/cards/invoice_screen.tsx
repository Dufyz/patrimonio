import { Fragment, useEffect, useMemo, useState } from 'react';
import { Icon } from '../../components/icon.js';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';

import { fetchAccountNames, fetchBook } from '../../api/book.js';
import type { EditableEntry } from '../../lib/ledger_entry_form.js';
import { fetchInvoice } from '../../api/invoice.js';
import type {
  InvoiceBlock,
  InvoiceLineResource,
  InvoiceResource,
} from '../../api/invoice.js';
import { deleteLine, deletePayment, moveLine } from '../../api/invoice_write.js';
import { ApiError } from '../../api/client.js';
import { fetchCategories } from '../../api/ledger_write.js';
import type { CategoryOption } from '../../api/ledger_write.js';
import { AlertModal, Menu } from '../../components/overlay.js';
import { newAttemptKey } from '../../lib/entry.js';
import {
  canReverse,
  readOnly,
  reversalMonth,
  reversalRequest,
} from '../../lib/invoice_actions.js';
import { NewEntryModal } from '../ledger/new_entry_modal.js';
import { InvoiceItemModal } from './invoice_item_modal.js';
import { usePreferences } from '../../components/preferences.js';
import { ScreenHeader } from '../../finance/components/screen_header.js';
import { PanelError } from '../../finance/components/states.js';
import { Button, Panel } from '../../components/primitives.js';
import { FilterBar, ToolbarSearch } from '../../components/filter_bar.js';
import {
  FinTable,
  SectionRow,
  SummaryRow,
  Th,
  THead,
} from '../../components/table_parts.js';
import { StatusTag } from '../../finance/components/tags.js';
import type { StatusKind } from '../../finance/components/tags.js';
import { financeRoutes } from '../../finance/lib/routes.js';
import { Arrow, LedgerKindTag } from '../ledger/ledger_parts.js';
import { TableScreenSkeleton } from '../../finance/components/screen_skeletons.js';
import { downloadCsv } from '../../finance/lib/csv.js';
import { monthLabel } from '../../lib/cards_view.js';
import { formatMoney } from '../../lib/format.js';
import { Select } from '../entry/fields.js';
import {
  BLOCKS,
  exportInvoiceRows,
  filterInvoiceLines,
  LINE_TYPE_LABEL,
  neighbours,
  subtotal,
} from '../../lib/invoice_view.js';

/**
 * CRT-04 e CRT-05 · A fatura de um cartão: o extrato completo em quatro blocos
 * (compras, parcelas, créditos, encargos), cada um com subtotal, e o total da
 * fatura. Busca e filtro por tipo só escondem linhas: o total não muda, e o
 * subtotal filtrado aparece ao lado. O mês e a busca moram na URL.
 */
export const InvoiceScreen = (): React.ReactElement => {
  const { id = '', month = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { hidden } = usePreferences();
  const [data, setData] = useState<InvoiceResource | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [categories, setCategories] = useState<ReadonlyMap<string, string>>(new Map());
  const [categoryList, setCategoryList] = useState<readonly CategoryOption[]>([]);
  const [dialog, setDialog] = useState<
    | { kind: 'credito' | 'encargo'; line?: InvoiceLineResource }
    | { kind: 'mover'; line: InvoiceLineResource }
    | { kind: 'excluir'; line: InvoiceLineResource }
    | { kind: 'pagamento'; paymentId: string }
    | null
  >(null);
  const [moveTo, setMoveTo] = useState('');
  const [entering, setEntering] = useState(false);
  const [editing, setEditing] = useState<{ id: string; entry: EditableEntry } | null>(
    null,
  );
  const [paying, setPaying] = useState(false);
  const [cats, setCats] = useState<readonly string[]>([]);
  const [installment, setInstallment] = useState('');
  const [sortValue, setSortValue] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);

  const query = params.get('q') ?? '';
  const types = (params.get('tipo') ?? '')
    .split(',')
    .filter((t): t is InvoiceBlock => t in LINE_TYPE_LABEL);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setFailed(false);
    fetchInvoice(id, month, controller.signal)
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    fetchAccountNames(controller.signal)
      .then(setNames)
      .catch(() => undefined);
    fetchCategories(controller.signal)
      .then((list) => {
        setCategoryList(list);
        setCategories(new Map(list.map((c) => [c.id, c.name])));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [id, month, reload]);

  const categoryName = (cid: string | null): string =>
    cid === null ? '' : (categories.get(cid) ?? '');
  const visible = useMemo(
    () =>
      data === null ? [] : filterInvoiceLines(data.lines, query, types, categoryName),
    [data, query, params, categories],
  );

  if (failed) {
    return (
      <PanelError
        title="Não foi possível carregar a fatura"
        onRetry={() => setReload((n) => n + 1)}
      />
    );
  }
  if (data === null) return <TableScreenSkeleton label="Carregando fatura" columns={5} />;

  const money = (value: string): string => formatMoney(value, { hidden }).text;
  const accountName = (aid: string): string => names.get(aid) ?? 'conta';
  const { summary, card } = data;
  const goTo = (m: string): void => {
    void navigate(
      `/cartoes/${card.id}/faturas/${m}${params.toString() === '' ? '' : `?${params}`}`,
    );
  };
  const set = (key: string, value: string): void => {
    const next = new URLSearchParams(params);
    if (value === '') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  const locked = readOnly(summary.status);
  const run = (job: Promise<unknown>): void => {
    void job
      .then(() => {
        setDialog(null);
        setReload((n) => n + 1);
      })
      .catch((error: unknown) => {
        setActionError(
          error instanceof ApiError ? error.message : 'Não foi possível concluir.',
        );
        setReload((n) => n + 1);
      });
  };
  const moveOptions = data.unpaid_months.filter((m) => m !== month);
  const dm = (iso: string): string => `${iso.slice(8)}/${iso.slice(5, 7)}`;
  const fullMonth = (key: string): string =>
    new Date(
      Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1),
    ).toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' });
  const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
  const statusWord = (status: string): string =>
    status === 'aberta'
      ? 'aberta'
      : status === 'paga'
        ? 'paga'
        : status === 'prevista'
          ? 'prevista'
          : status === 'parcial'
            ? 'parcial'
            : 'fechada';
  const isPaid = summary.status === 'paga';
  const lastPayment = data.payments
    .map((p) => p.date)
    .sort()
    .at(-1);
  const payer = accountName(card.pay_account_id);
  const bare = (value: string): string => formatMoney(value, { hidden, bare: true }).text;
  const shownLines = [...visible].filter(
    (l) =>
      (cats.length === 0 || (l.category_id !== null && cats.includes(l.category_id))) &&
      (installment === '' || (installment === 'parcelado') === (l.installment !== null)),
  );
  const sorted =
    sortValue === ''
      ? shownLines
      : [...shownLines].sort((a, b) =>
          sortValue === 'maior'
            ? Number(b.amount) - Number(a.amount)
            : Number(a.amount) - Number(b.amount),
        );
  const payable = data.payable;
  const nb = neighbours(data.months, month);
  const filtered =
    query !== '' || types.length > 0 || cats.length > 0 || installment !== '';
  const statusKind = (status: string): StatusKind =>
    status === 'aberta' || status === 'paga' || status === 'prevista'
      ? status
      : 'fechada';
  const startEdit = (line: InvoiceLineResource): void => {
    setActionError(null);
    void fetchBook({ from: line.date, to: line.date, cartao: [card.id] })
      .then((book) => {
        const row = book.rows.find((r) => r.id === line.id);
        if (row === undefined || row.entry === null) {
          setActionError('Não foi possível abrir esta movimentação para edição.');
          return;
        }
        setEditing({ id: row.id, entry: row.entry as unknown as EditableEntry });
      })
      .catch(() => setActionError('Não foi possível abrir esta movimentação.'));
  };
  const entriesLink = financeRoutes.entries(`cartao=${encodeURIComponent(card.id)}`);

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader
        title={card.name}
        subtitle={`Final ${card.last4} · paga com ${payer} · limite ${money(data.limit.total)} · disponível ${money(data.limit.available)}`}
        crumbs={[
          { label: 'Cartões', to: financeRoutes.cards() },
          { label: card.name, to: financeRoutes.card(card.id) },
          { label: `Fatura de ${fullMonth(month)}` },
        ]}
        primary={
          locked ? undefined : { label: 'Movimentação', onClick: () => setEntering(true) }
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <Panel className="overflow-visible">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Fatura anterior"
                  disabled={nb.prev === null}
                  onClick={() => nb.prev !== null && goTo(nb.prev)}
                >
                  <Icon name="chevron-left" />
                </Button>
                <h2 className="min-w-32 text-center text-panel-title font-semibold">
                  {cap(fullMonth(month))} {month.slice(0, 4)}
                </h2>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Próxima fatura"
                  disabled={nb.next === null}
                  onClick={() => nb.next !== null && goTo(nb.next)}
                >
                  <Icon name="chevron-right" />
                </Button>
              </div>
              <StatusTag
                status={statusKind(summary.status)}
                label={statusWord(summary.status)}
              />
              <span className="text-xs text-ink-3">
                {isPaid
                  ? `paga em ${lastPayment === undefined ? '—' : dm(lastPayment)} com ${payer}`
                  : `fecha em ${dm(summary.closing)} · vence ${dm(summary.due)}`}
                {' · '}
                {dm(data.period.from)} a {dm(data.period.to)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {locked ? null : (
                <>
                  <Button onClick={() => setDialog({ kind: 'credito' })}>
                    Novo crédito
                  </Button>
                  <Button onClick={() => setDialog({ kind: 'encargo' })}>
                    Novo encargo
                  </Button>
                </>
              )}
              <Button
                icon="download"
                onClick={() =>
                  downloadCsv(
                    `fatura-${card.name}-${month}.csv`,
                    exportInvoiceRows(data.lines, categoryName),
                  )
                }
              >
                Exportar
              </Button>
              {payable !== null && !isPaid ? (
                <Button variant="primary" onClick={() => setPaying(true)}>
                  Pagar fatura
                </Button>
              ) : null}
            </div>
          </header>
          {isPaid && data.payments.length > 0 ? (
            <div className="border-b border-line">
              <FinTable caption="Pagamento da fatura">
                <THead>
                  <Th>Dia</Th>
                  <Th>Descrição</Th>
                  <Th className="max-md:hidden">Tipo</Th>
                  <Th>Conta → Cartão</Th>
                  <Th align="right">Valor (R$)</Th>
                  <Th>
                    <span className="sr-only">Ações</span>
                  </Th>
                </THead>
                <tbody>
                  {data.payments.map((p) => (
                    <tr key={p.id} className="border-t border-line">
                      <td className="tabular px-3 py-[var(--row-pad)] text-ink-2">
                        {dm(p.date)}
                      </td>
                      <td className="px-3 py-[var(--row-pad)] font-medium">
                        Pagamento da fatura {card.name} ({fullMonth(month).slice(0, 3)})
                      </td>
                      <td className="px-3 py-[var(--row-pad)] max-md:hidden">
                        <LedgerKindTag kind="PAGAMENTO_FATURA" planned={false} />
                      </td>
                      <td className="px-3 py-[var(--row-pad)]">
                        {accountName(p.account_id)}
                        <Arrow />
                        {card.name}
                      </td>
                      <td className="tabular px-3 py-[var(--row-pad)] text-right font-semibold">
                        −{bare(p.amount)}
                      </td>
                      <td className="px-3 py-[var(--row-pad)] text-right">
                        <button
                          type="button"
                          className="cursor-pointer text-xs text-negative underline"
                          onClick={() => {
                            setActionError(null);
                            setDialog({ kind: 'pagamento', paymentId: p.id });
                          }}
                        >
                          Excluir pagamento
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </FinTable>
            </div>
          ) : null}
          <FilterBar
            search={
              <ToolbarSearch
                value={query}
                label="Buscar na fatura"
                placeholder="Buscar na fatura"
                onChange={(q) => set('q', q)}
              />
            }
            fields={[
              {
                id: 'tipo',
                label: 'Tipo',
                icon: 'tag',
                options: BLOCKS.map((b) => ({ id: b.id, label: LINE_TYPE_LABEL[b.id] })),
                selected: types,
                onChange: (next) => set('tipo', next.join(',')),
              },
              {
                id: 'categoria',
                label: 'Categoria',
                icon: 'tag',
                options: categoryList.map((c) => ({ id: c.id, label: c.name })),
                selected: cats,
                onChange: setCats,
              },
              {
                id: 'parcelado',
                label: 'Parcelado',
                icon: 'card',
                options: [
                  { id: 'parcelado', label: 'Parcelado' },
                  { id: 'avista', label: 'À vista' },
                ],
                selected: installment === '' ? [] : [installment],
                onChange: (next) => setInstallment(next.at(-1) ?? ''),
              },
            ]}
            extraCount={query === '' ? 0 : 1}
            display={{
              sortBy: {
                label: 'Ordenar por',
                value: sortValue,
                options: [
                  { value: '', label: 'Data' },
                  { value: 'maior', label: 'Maior valor' },
                  { value: 'menor', label: 'Menor valor' },
                ],
                onChange: setSortValue,
              },
            }}
          />
          {actionError !== null && dialog === null ? (
            <p role="alert" className="px-4 py-2 text-sm text-negative">
              {actionError}
            </p>
          ) : null}
          <FinTable caption="Linhas da fatura">
            <THead>
              <Th>Dia</Th>
              <Th>Descrição</Th>
              <Th className="max-md:hidden">Categoria</Th>
              <Th align="right">Valor (R$)</Th>
              <Th>
                <span className="sr-only">Ações</span>
              </Th>
            </THead>
            <tbody>
              {BLOCKS.map((block) => {
                const lines = sorted.filter((l) => l.block === block.id);
                const total = data.totals[block.id];
                return (
                  <Fragment key={block.id}>
                    <SectionRow
                      colSpan={5}
                      label={block.label}
                      summary={`${lines.length} ${lines.length === 1 ? 'linha' : 'linhas'}`}
                    />
                    {lines.length === 0 ? (
                      <tr className="border-t border-line">
                        <td colSpan={5} className="px-3 py-[var(--row-pad)] text-ink-3">
                          {block.empty}
                        </td>
                      </tr>
                    ) : (
                      lines.map((l) => (
                        <tr key={l.id} className="border-t border-line">
                          <td className="tabular px-3 py-[var(--row-pad)] text-ink-2">
                            {dm(l.date)}
                          </td>
                          <td className="px-3 py-[var(--row-pad)] font-medium">
                            {l.description}
                            {l.installment !== null && (
                              <span className="ml-1.5 rounded-[4px] bg-panel-2 px-1.5 py-0.5 text-xs font-normal text-ink-2">
                                {l.installment.no}/{l.installment.total}
                              </span>
                            )}
                            {l.forecast && (
                              <span className="ml-1.5 text-xs font-normal text-ink-3 max-sm:hidden">
                                prevista
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-[var(--row-pad)] text-ink-2 max-md:hidden">
                            {categoryName(l.category_id) || '—'}
                          </td>
                          <td className="tabular px-3 py-[var(--row-pad)] text-right font-medium">
                            {l.block === 'creditos'
                              ? `+${bare(l.amount)}`
                              : `−${bare(l.amount)}`}
                          </td>
                          <td className="px-3 py-[var(--row-pad)] text-right">
                            {!locked && (
                              <Menu
                                label={`Ações de ${l.description}`}
                                items={[
                                  {
                                    id: 'editar',
                                    label: 'Editar',
                                    icon: <Icon name="pencil" />,
                                    disabled: l.origin !== 'entry',
                                    onSelect: () => startEdit(l),
                                  },
                                  {
                                    id: 'estornar',
                                    label: 'Estornar',
                                    icon: <Icon name="undo" />,
                                    disabled: !canReverse(l, summary.status),
                                    onSelect: () =>
                                      setDialog({ kind: 'credito', line: l }),
                                  },
                                  {
                                    id: 'mover',
                                    label: 'Mover de fatura',
                                    icon: <Icon name="card" />,
                                    onSelect: () => {
                                      setMoveTo('');
                                      setActionError(null);
                                      setDialog({ kind: 'mover', line: l });
                                    },
                                  },
                                  {
                                    id: 'excluir',
                                    label: 'Excluir',
                                    icon: <Icon name="trash" />,
                                    destructive: true,
                                    onSelect: () => {
                                      setActionError(null);
                                      setDialog({ kind: 'excluir', line: l });
                                    },
                                  },
                                ]}
                              />
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                    <SummaryRow>
                      <td colSpan={3} className="px-3 py-[var(--row-pad)] text-left">
                        Subtotal · {block.label.toLowerCase()}
                      </td>
                      <td className="tabular px-3 py-[var(--row-pad)] text-right">
                        {block.id === 'creditos' ? '+' : '−'}
                        {bare(total)}
                      </td>
                      <td />
                    </SummaryRow>
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              {filtered && (
                <SummaryRow>
                  <th
                    scope="row"
                    colSpan={3}
                    className="px-3 py-[var(--row-pad)] text-left"
                  >
                    Subtotal filtrado
                  </th>
                  <td className="tabular px-3 py-[var(--row-pad)] text-right">
                    {money(subtotal(sorted))}
                  </td>
                  <td />
                </SummaryRow>
              )}
              <SummaryRow kind="total">
                <th
                  scope="row"
                  colSpan={3}
                  className="px-3 py-[var(--row-pad)] text-left"
                >
                  Total da fatura
                </th>
                <td className="tabular px-3 py-[var(--row-pad)] text-right">
                  {money(data.totals.total)}
                </td>
                <td />
              </SummaryRow>
            </tfoot>
          </FinTable>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[0.8125rem] text-ink-3">
            <span>
              {isPaid
                ? 'Fatura paga: as linhas não mudam mais.'
                : 'Cada compra é uma despesa na data em que foi feita; o total da fatura soma os quatro blocos.'}
            </span>
            <Link to={entriesLink} className="text-accent hover:underline">
              Ver em Movimentações com este cartão
            </Link>
          </footer>
        </Panel>
        <Panel
          title="Faturas"
          hint={<span className="text-xs text-ink-3">{card.name}</span>}
        >
          <ul>
            {data.invoices.map((i) => (
              <li key={i.month} className="border-t border-line first:border-t-0">
                <Link
                  to={financeRoutes.card(card.id, i.month)}
                  aria-current={i.month === month ? 'page' : undefined}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 text-[0.8125rem] hover:bg-panel-2 ${i.month === month ? 'bg-accent-soft font-semibold' : ''}`}
                >
                  <span className="flex flex-col">
                    <span>
                      {cap(fullMonth(i.month))} {i.month.slice(0, 4)}
                    </span>
                    <span className="text-xs font-normal text-ink-3">
                      {statusWord(i.status)}
                    </span>
                  </span>
                  <span className="tabular">{money(i.total)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      {paying && (
        <NewEntryModal
          today={data.as_of}
          accounts={[...names].map(([aid, name]) => ({ id: aid, name }))}
          context={{ cardId: card.id, invoice: true }}
          initialKind="PAGAMENTO_FATURA"
          onSaved={() => setReload((n) => n + 1)}
          onClose={() => setPaying(false)}
          onConflict={() => setReload((n) => n + 1)}
        />
      )}
      {editing !== null && (
        <NewEntryModal
          today={data.summary.closing}
          accounts={[...names].map(([aid, name]) => ({ id: aid, name }))}
          context={{ cardId: card.id }}
          editing={editing}
          onSaved={() => setReload((n) => n + 1)}
          onClose={() => setEditing(null)}
        />
      )}
      {entering && (
        <NewEntryModal
          today={data.summary.closing}
          accounts={[...names].map(([aid, name]) => ({ id: aid, name }))}
          context={{ cardId: card.id }}
          initialKind="DESPESA"
          onSaved={() => setReload((n) => n + 1)}
          onClose={() => setEntering(false)}
        />
      )}
      {(dialog?.kind === 'credito' || dialog?.kind === 'encargo') && (
        <InvoiceItemModal
          cardId={card.id}
          kind={dialog.kind}
          month={
            dialog.line === undefined
              ? month
              : (reversalMonth(month, data.unpaid_months) ?? month)
          }
          months={data.unpaid_months}
          categories={categoryList}
          reversesId={dialog.line?.id}
          initial={
            dialog.line === undefined
              ? undefined
              : (() => {
                  const r = reversalRequest(dialog.line, month);
                  return {
                    subtype: r.subtype,
                    description: r.description,
                    amount: r.amount.replace('.', ','),
                  };
                })()
          }
          onSaved={() => setReload((n) => n + 1)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'mover' && (
        <AlertModal
          icon="swap"
          open
          danger={false}
          title={`Mover "${dialog.line.description}" de fatura`}
          message={
            <>
              <Select
                aria-label="Mover para a fatura"
                invalid={false}
                placeholder="Escolha a fatura"
                options={moveOptions.map((m) => ({ id: m, name: monthLabel(m) }))}
                value={moveTo}
                onChange={(e) => setMoveTo(e.target.value)}
              />
              {actionError !== null && (
                <span role="alert" className="mt-2 block text-negative">
                  {actionError}
                </span>
              )}
            </>
          }
          cancelLabel="Cancelar"
          confirmLabel="Mover"
          pending={moveTo === ''}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            run(moveLine(dialog.line.origin, dialog.line.id, moveTo, newAttemptKey()))
          }
        />
      )}
      {dialog?.kind === 'pagamento' && (
        <AlertModal
          open
          title="Excluir o pagamento?"
          message={
            <>
              O valor volta para a conta e a fatura reabre.
              {actionError !== null && (
                <span role="alert" className="mt-2 block text-negative">
                  {actionError}
                </span>
              )}
            </>
          }
          cancelLabel="Cancelar"
          confirmLabel="Excluir pagamento"
          onCancel={() => setDialog(null)}
          onConfirm={() => run(deletePayment(dialog.paymentId, newAttemptKey()))}
        />
      )}
      {dialog?.kind === 'excluir' && (
        <AlertModal
          open
          title={`Excluir "${dialog.line.description}"?`}
          message={
            <>
              A linha sai da fatura
              {dialog.line.installment === null ? '' : ' (só esta parcela)'}.
              {actionError !== null && (
                <span role="alert" className="mt-2 block text-negative">
                  {actionError}
                </span>
              )}
            </>
          }
          cancelLabel="Cancelar"
          confirmLabel="Excluir"
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            run(
              deleteLine(
                dialog.line.origin,
                dialog.line.id,
                dialog.line.installment !== null,
                newAttemptKey(),
              ),
            )
          }
        />
      )}
    </div>
  );
};
