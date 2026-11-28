import type { BookResponse, BookRowResource } from '@patrimonio/contracts';

/**
 * LAN-01 · O que a tela Movimentações decide sobre as linhas do livro de Finanças.
 *
 * O valor vem sempre positivo e o sinal vem do tipo (RN-U1). Receita entra (+);
 * despesa e pagamento de fatura saem (−); transferência não tem sinal.
 */
export type Sign = '+' | '-' | '';

const SIGN: Readonly<Record<BookRowResource['kind'], Sign>> = {
  RECEITA: '+',
  DESPESA: '-',
  PAGAMENTO_FATURA: '-',
  TRANSFERENCIA: '',
};

export const signOf = (kind: BookRowResource['kind']): Sign => SIGN[kind];

const WEEKDAYS = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
] as const;

/** `2026-11-11` → `Quarta, 11/11`. Sem fuso: a data é só calendário. */
export const dayLabel = (date: string): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? '';
  return `${weekday}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
};

const SHORT_WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;

/** `2026-11-11` → `qua, 11/11`; o dia de hoje leva "· hoje". */
export const dayHeading = (date: string, today: string): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const weekday = SHORT_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? '';
  const base = `${weekday}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
  return date === today ? `${base} · hoje` : base;
};

export type DaySection = {
  readonly date: string;
  readonly label: string;
  readonly rows: readonly BookRowResource[];
};

/** Mais novo primeiro; a ordem das linhas dentro do dia é a do servidor. */
export const sectionsByDay = (
  rows: readonly BookRowResource[],
): readonly DaySection[] => {
  const byDate = new Map<string, BookRowResource[]>();
  for (const row of rows) {
    const list = byDate.get(row.date) ?? [];
    list.push(row);
    byDate.set(row.date, list);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => ({ date, label: dayLabel(date), rows: list }));
};

/** O que a linha soma ao saldo do mês: só receita e despesa lançadas. */
export const countsInBalance = (row: BookRowResource): boolean =>
  row.situation === 'lancado' &&
  row.amount !== null &&
  (row.kind === 'RECEITA' || row.kind === 'DESPESA');

const SCALE = 8;

const toScaled = (value: string): bigint => {
  const negative = value.startsWith('-');
  const [int = '0', frac = ''] = value.replace(/^[+-]/, '').split('.');
  const scaled = BigInt(int + frac.padEnd(SCALE, '0').slice(0, SCALE));
  return negative ? -scaled : scaled;
};

/** Soma assinada da coluna Valor das linhas lançadas que entram no saldo. */
export const postedBalance = (rows: readonly BookRowResource[]): bigint =>
  rows.reduce((sum, row) => {
    if (!countsInBalance(row) || row.amount === null) return sum;
    const value = toScaled(row.amount);
    return signOf(row.kind) === '-' ? sum - value : sum + value;
  }, 0n);

const fromScaled = (value: bigint): string => {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(SCALE + 1, '0');
  const int = digits.slice(0, -SCALE);
  const frac = digits.slice(-SCALE).replace(/0+$/, '');
  return `${negative ? '-' : ''}${int}${frac === '' ? '' : `.${frac}`}`;
};

/** Efeito líquido das linhas lançadas, com o sinal que a lista mostra. */
export const postedNet = (rows: readonly BookRowResource[]): string =>
  fromScaled(
    rows.reduce((sum, row) => {
      if (row.situation !== 'lancado' || row.amount === null) return sum;
      const sign = signOf(row.kind);
      const value = toScaled(row.amount);
      return sign === '-' ? sum - value : sign === '+' ? sum + value : sum;
    }, 0n),
  );

/** O `saldo_do_mes` do servidor na mesma escala, para conferir a soma. */
export const balanceOf = (book: Pick<BookResponse, 'totals'>): bigint =>
  toScaled(book.totals.saldo_do_mes);

export type PlannedSection = {
  readonly rows: readonly BookRowResource[];
  readonly overdue: number;
  /** "3 previstos · 1 vencido"; sem vencidos, só a contagem. */
  readonly counter: string;
};

const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;

/** LAN-02 · Os previstos, do mais próximo ao mais distante; vencido é data < hoje. */
export const plannedSection = (
  rows: readonly BookRowResource[],
  today: string,
): PlannedSection => {
  const planned = rows
    .filter((r) => r.situation === 'previsto')
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const overdue = planned.filter((r) => r.date < today).length;
  const base = plural(planned.length, 'previsto', 'previstos');
  return {
    rows: planned,
    overdue,
    counter: overdue === 0 ? base : `${base} · ${plural(overdue, 'vencido', 'vencidos')}`,
  };
};

/** "venceu em dd/mm" para o previsto cuja data já passou. */
export const overdueNote = (date: string, today: string): string | null =>
  date < today ? `venceu em ${date.slice(8)}/${date.slice(5, 7)}` : null;

export const GROUPINGS = ['dia', 'tipo', 'conta'] as const;
export type Grouping = (typeof GROUPINGS)[number];

export const GROUPING_LABEL: Readonly<Record<Grouping, string>> = {
  dia: 'Dia',
  tipo: 'Tipo',
  conta: 'Conta',
};

/** A ordem das seções no agrupamento por tipo, como na prancha 2.2. */
export const KIND_ORDER: readonly BookRowResource['kind'][] = [
  'DESPESA',
  'RECEITA',
  'TRANSFERENCIA',
  'PAGAMENTO_FATURA',
];

type ApiGroup = NonNullable<BookResponse['groups']>[number];

export type GroupSection = {
  readonly key: string;
  readonly label: string;
  /** "conta", "cartão": só no agrupamento por conta. */
  readonly tag: string | null;
  /** Inclui os previstos (LAN-05, item 4). */
  readonly count: number;
  readonly rows: readonly BookRowResource[];
  /** Somas e efeito do grupo, calculados no servidor (RN-U16). */
  readonly sums: ApiGroup['sums'];
  readonly efeito: ApiGroup['efeito'];
  readonly flow: ApiGroup['flow'];
};

/** Previstos primeiro dentro do grupo; o resto na ordem do servidor. */
const plannedFirst = (rows: readonly BookRowResource[]): readonly BookRowResource[] => [
  ...rows.filter((r) => r.situation === 'previsto'),
  ...rows.filter((r) => r.situation !== 'previsto'),
];

export const sectionsOfGroups = (
  groups: NonNullable<BookResponse['groups']>,
  by: Grouping,
  kindLabel: (kind: string) => string,
): readonly GroupSection[] => {
  const shown = groups
    .map((g) => {
      // Por dia só o lançado entra na seção; o previsto tem a sua, no topo.
      const rows =
        by === 'dia' ? g.rows.filter((r) => r.situation === 'lancado') : g.rows;
      return {
        key: g.key,
        label:
          by === 'tipo' ? kindLabel(g.key) : by === 'dia' ? dayLabel(g.key) : g.label,
        tag: g.tag,
        count: rows.length,
        rows: plannedFirst(rows),
        sums: g.sums,
        efeito: g.efeito,
        flow: g.flow,
      };
    })
    .filter((g) => g.count > 0);
  return by === 'tipo'
    ? [...shown].sort(
        (a, b) =>
          KIND_ORDER.indexOf(a.key as BookRowResource['kind']) -
          KIND_ORDER.indexOf(b.key as BookRowResource['kind']),
      )
    : shown;
};

/** LAN-08 · Só linha lançada é selecionável. */
export const selectable = (row: BookRowResource): boolean => row.situation === 'lancado';

export const EXPORT_HEADER = [
  'Data',
  'Descrição',
  'Tipo',
  'Situação',
  'Valor',
  'Conta',
] as const;

/** Números sem moeda e com ponto decimal; o valor leva o sinal do tipo. */
export const exportRows = (
  rows: readonly BookRowResource[],
  kindLabel: (kind: string) => string,
): readonly (readonly string[])[] => [
  [...EXPORT_HEADER],
  ...rows.map((r) => [
    r.date,
    r.description,
    kindLabel(r.kind),
    r.situation === 'previsto' ? 'Previsto' : 'Lançado',
    r.amount === null ? '' : `${signOf(r.kind) === '-' ? '-' : ''}${r.amount}`,
    r.account_id ?? '',
  ]),
];
