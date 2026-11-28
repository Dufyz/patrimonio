import type { DateOnly } from '@patrimonio/domain';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import type { Band, Series } from '../lib/chart/series.js';
import {
  bandPath,
  bandSegments,
  bandValuesOf,
  downsample,
  linePath,
  markerValues,
  nearestIndex,
  splitSegments,
  tooltipSide,
  valuesOf,
} from '../lib/chart/series.js';
import { domainOf, linearScale } from '../lib/chart/scale.js';
import { formatCompact, formatMoney, formatPercent } from '../lib/format.js';
import { areaFill } from '../lib/tokens.js';
import { Money, MoneyChange, Percent } from './number.js';
import { useElementWidth } from './use_element_width.js';
import { ChartDataTable } from './chart_data_table.js';
import { useValuesHidden } from './preferences.js';

/**
 * D-08 · O gráfico de série.
 *
 * Um componente só atende à área empilhada do patrimônio e às linhas de retorno
 * contra benchmark, porque os dois têm o mesmo eixo, a mesma dica e a mesma
 * legenda — e a dica é a parte que mais custa a acertar. O gráfico de barras
 * por mês é outro componente, porque o eixo dele é categórico.
 *
 * As quatro decisões que a prancha e o backlog cobram, e onde elas estão:
 * a dica segue o cursor com linha vertical e mostra todas as séries na data;
 * ela troca de lado perto da borda (`tooltipSide`); clicar na legenda isola ou
 * esconde a série; e buraco aparece como buraco (`splitSegments`), nunca como
 * interpolação.
 */

/**
 * O gráfico das pranchas v2 não tem eixo vertical nem grade: o valor está na
 * legenda, no rótulo do fim da linha e na dica. Sobra a linha de base e as
 * datas. A margem direita só cresce quando há rótulo de fim de linha.
 */
const MARGIN = { top: 8, right: 12, bottom: 24, left: 0 } as const;
/** A altura mínima entre dois rótulos finais, em px. */
const END_LABEL_GAP = 14;

const END_LABEL_MARGIN = 92;
const DEFAULT_HEIGHT = 240;

export type ChartBand = {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly values: readonly Band[];
  /** O valor na legenda leva sinal e cor de resultado: rendimento, proventos. */
  readonly signed?: boolean | undefined;
};

/**
 * Uma marca sobre a linha: a compra e a venda de quem olha, no gráfico de
 * preço do ativo (T-03). Ela não é uma série — não tem valor em toda data, e
 * entrar na legenda como se tivesse faria "esconder a série" esconder a linha
 * inteira em vez das marcas.
 */
export type ChartMarker = {
  readonly id: string;
  readonly date: DateOnly;
  readonly value: string;
  readonly color: string;
  readonly label: string;
};

/**
 * A linha horizontal de referência: o preço médio, no gráfico do ativo. É
 * tracejada e rotulada porque ela responde a pergunta que o gráfico de preço
 * sempre provoca — estou acima ou abaixo do que paguei.
 */
export type ChartReference = {
  readonly value: string;
  /** O rótulo sobre a própria linha, no gráfico. */
  readonly label: string;
  readonly color: string;
  /** Como ela se chama na legenda, quando é diferente do rótulo. */
  readonly legend?: string | undefined;
  /** Sem entrada na legenda: o rótulo sobre a linha já a nomeia. */
  readonly hideLegend?: boolean | undefined;
  /** O valor em negrito depois do nome, na legenda: "Preço médio 171,81". */
  readonly legendValue?: React.ReactNode;
};

export type SeriesChartProps = {
  readonly dates: readonly DateOnly[];
  readonly series?: readonly Series[];
  /** Faixas empilhadas, com o par já resolvido pela `api`. */
  readonly bands?: readonly ChartBand[];
  readonly valueFormat: 'money' | 'percent';
  readonly ariaLabel: string;
  readonly height?: number;
  /** Área empilhada começa em zero; linha de retorno pode descer abaixo dele. */
  readonly fromZero?: boolean;
  /** Piso do eixo (de `axisFloor`): o gráfico começa nele em vez de no zero. */
  readonly floor?: number | undefined;
  readonly xTickLabel: (date: DateOnly) => string;
  readonly tooltipDateLabel: (date: DateOnly) => string;
  readonly width?: number | undefined;
  /** As séries visíveis, para a exportação da tela usar o mesmo recorte. */
  readonly onVisibleChange?: ((visible: readonly string[]) => void) | undefined;
  readonly markers?: readonly ChartMarker[] | undefined;
  /** Como as marcas se chamam na legenda: "Compras", na página do ativo. */
  readonly markerLegend?: string | undefined;
  readonly reference?: ChartReference | undefined;
  /**
   * O primeira movimentação da carteira. Antes dele não há história, e a faixa
   * hachurada diz isso em vez de deixar uma linha reta no zero parecer dado.
   */
  readonly inception?: DateOnly | null | undefined;
  /** O valor de cada série no fim da linha, fora da área de desenho. */
  readonly endLabels?: boolean | undefined;
  /** O ponto sobre o último valor da série marcada com `emphasis`. */
  readonly endDot?: boolean | undefined;
  /** Troca o valor da legenda de uma série ou faixa: "Preço +44,7%". */
  /** Só estas séries levam o rótulo do fim da linha; ausente, todas levam. */
  readonly endLabelSeries?: readonly string[] | undefined;
  /** O rótulo do fim em forma compacta, `R$ 277k`, para metas de seis dígitos. */
  readonly compactEndLabels?: boolean | undefined;
  /** Série única e óbvia, como o rendimento acumulado, dispensa a legenda. */
  readonly legend?: boolean | undefined;
  readonly legendValues?: Readonly<Record<string, React.ReactNode>> | undefined;
};

export const SeriesChart = ({
  dates,
  series = [],
  bands = [],
  valueFormat,
  ariaLabel,
  height = DEFAULT_HEIGHT,
  fromZero = false,
  floor,
  xTickLabel,
  tooltipDateLabel,
  width: forcedWidth,
  onVisibleChange,
  markers = [],
  markerLegend,
  reference,
  inception,
  endLabels = false,
  endDot = false,
  legendValues,
  legend = true,
  endLabelSeries,
  compactEndLabels = false,
}: SeriesChartProps): React.ReactElement => {
  const hatchId = useId();
  const container = useRef<HTMLDivElement>(null);
  const measured = useElementWidth(container, 720);
  const width = forcedWidth ?? measured;
  const hiddenValues = useValuesHidden();

  const [hidden, setHidden] = useState<readonly string[]>([]);
  const [isolated, setIsolated] = useState<string | null>(null);
  const [hover, setHover] = useState<{ index: number; x: number } | null>(null);

  const isVisible = (id: string): boolean =>
    isolated === null ? !hidden.includes(id) : isolated === id;

  const visibleSeries = series.filter((entry) => isVisible(entry.id));
  const visibleBands = bands.filter((entry) => isVisible(entry.id));

  const marginRight = endLabels ? END_LABEL_MARGIN : MARGIN.right;
  const plotWidth = Math.max(1, width - MARGIN.left - marginRight);
  const plotHeight = Math.max(1, height - MARGIN.top - MARGIN.bottom);

  /**
   * Dez anos de série diária são milhares de pontos por série. Reduzir para um
   * ponto por pixel dá o mesmo traço e mantém o cursor fluido — e os extremos
   * de cada balde sobrevivem, então nenhum pico some.
   */
  const reduced = useMemo(
    () =>
      visibleSeries.map((entry) => ({
        ...entry,
        points: downsample(entry.points, Math.max(2, Math.round(plotWidth))),
      })),
    [visibleSeries, plotWidth],
  );

  // A referência e as marcas entram no domínio: um preço médio fora da escala
  // sairia desenhado na borda, dizendo que a posição está no limite do gráfico
  // quando ela está fora dele.
  const values = [
    ...valuesOf(reduced),
    ...visibleBands.flatMap((band) => bandValuesOf(band.values)),
    ...markerValues(markers),
    ...(reference === undefined ? [] : markerValues([{ value: reference.value }])),
  ];
  const domain = domainOf(
    values,
    floor === undefined ? { fromZero } : { fromZero, floor },
  );

  const x = linearScale([0, Math.max(1, dates.length - 1)], [0, plotWidth]);
  const y = linearScale(domain, [plotHeight, 0]);

  // O rótulo final de uma série e o da meta caem juntos quando a série chega na
  // meta: um sobe e o outro desce, em vez de um texto escrito por cima do outro.
  const referenceY =
    reference === undefined || Number.isNaN(Number(reference.value))
      ? null
      : y(Number(reference.value));
  const labelledEnds = !endLabels
    ? []
    : reduced.flatMap((entry) => {
        if (endLabelSeries !== undefined && !endLabelSeries.includes(entry.id)) return [];
        const last = Number(entry.points.at(-1)?.value);

        return Number.isNaN(last) ? [] : [y(last)];
      });
  const seriesNudge = (seriesY: number): number => {
    if (!endLabels || referenceY === null) return 0;
    if (Math.abs(seriesY - referenceY) >= END_LABEL_GAP) return 0;

    return seriesY >= referenceY ? END_LABEL_GAP / 2 : -END_LABEL_GAP / 2;
  };
  const referenceNudge =
    referenceY === null
      ? 0
      : 0 -
        seriesNudge(
          labelledEnds.find((end) => Math.abs(end - referenceY) < END_LABEL_GAP) ??
            Number.POSITIVE_INFINITY,
        );
  const baseline = y(Math.max(domain[0], Math.min(0, domain[1])));

  // Onde a história começa: o primeiro dia da série em ou depois do primeiro
  // movimentação. Antes dele, a faixa hachurada.
  const inceptionIndex =
    inception === null || inception === undefined
      ? -1
      : dates.findIndex((candidate) => candidate >= inception);
  const hatchWidth = inceptionIndex > 0 ? x(inceptionIndex) : 0;

  const xTickIndexes = useMemo(() => {
    if (dates.length === 0) return [];
    const wanted = Math.max(2, Math.min(7, Math.floor(plotWidth / 110)));
    const step = Math.max(1, Math.floor((dates.length - 1) / (wanted - 1)));
    const out: number[] = [];
    for (let index = 0; index < dates.length; index += step) out.push(index);

    // O último ponto sempre ganha etiqueta — é a data que a pessoa procura
    // primeiro. Quando o passo não cai exatamente nele, a etiqueta anterior
    // fica a meio passo de distância e as duas se sobrepõem, então ela sai:
    // duas datas impressas uma sobre a outra não são duas datas.
    const last = dates.length - 1;
    if (out.at(-1) !== last) {
      if (last - (out.at(-1) ?? 0) < step / 2 && out.length > 1) out.pop();
      out.push(last);
    }
    return out;
  }, [dates.length, plotWidth]);

  /**
   * Onde a marca cai no eixo. A data do negócio pode não ter preço — compra em
   * dia sem pregão na série, feriado, papel que parou de negociar —, e aí ela
   * vai para o primeiro dia da série em ou depois dela, em vez de sumir.
   */
  const indexOfDate = (date: DateOnly): number => {
    const exact = dates.indexOf(date);
    if (exact >= 0) return exact;
    const after = dates.findIndex((candidate) => candidate >= date);
    return after;
  };

  const placedMarkers = markers.flatMap((marker) => {
    const index = indexOfDate(marker.date);
    const value = Number(marker.value);
    if (index < 0 || Number.isNaN(value)) return [];
    return [{ ...marker, index, numeric: value }];
  });

  const toggleSeries = (id: string, isolate: boolean): void => {
    if (isolate) {
      setIsolated((current) => (current === id ? null : id));
      return;
    }
    setHidden((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };

  const visibleKey = [...bands.map((band) => band.id), ...series.map((entry) => entry.id)]
    .filter(isVisible)
    .join(',');

  // A exportação da tela leva o mesmo recorte que está no gráfico, então quem
  // está acima precisa saber o que a legenda escondeu.
  useEffect(() => {
    onVisibleChange?.(visibleKey === '' ? [] : visibleKey.split(','));
  }, [visibleKey, onVisibleChange]);

  const onPointer = (event: React.PointerEvent<SVGSVGElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX = event.clientX - bounds.left - MARGIN.left;
    const index = nearestIndex(pointerX, dates.length, x);
    if (index < 0) return;
    setHover({ index, x: x(index) });
  };

  const hovered = hover === null ? undefined : dates[hover.index];
  const side = hover === null ? 'right' : tooltipSide(hover.x, plotWidth, 220);

  return (
    <div ref={container} className="flex w-full flex-col gap-2">
      <div className="relative">
        <svg
          role="img"
          aria-label={ariaLabel}
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="touch-none select-none"
          onPointerMove={onPointer}
          onPointerLeave={() => setHover(null)}
        >
          <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
            {hatchWidth > 0 ? (
              <g aria-hidden="true">
                <defs>
                  <pattern
                    id={hatchId}
                    width={7}
                    height={7}
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <line
                      x1={0}
                      x2={0}
                      y1={0}
                      y2={7}
                      className="stroke-line"
                      strokeWidth={1}
                    />
                  </pattern>
                </defs>
                <rect
                  x={0}
                  y={0}
                  width={hatchWidth}
                  height={plotHeight}
                  fill={`url(#${hatchId})`}
                />
                <line
                  x1={hatchWidth}
                  x2={hatchWidth}
                  y1={0}
                  y2={plotHeight}
                  className="stroke-line-2"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {hatchWidth > 150 ? (
                  <text
                    x={hatchWidth / 2}
                    y={baseline - 14}
                    textAnchor="middle"
                    className="fill-ink-3 text-label"
                  >
                    antes da primeira movimentação
                  </text>
                ) : null}
              </g>
            ) : null}

            {reduced.map((entry) =>
              entry.area === true
                ? splitSegments(entry.points).map((segment, index) => (
                    <path
                      key={`${entry.id}-area-${index}`}
                      d={`${linePath(segment, x, y)} L${x(segment.at(-1)?.index ?? 0)},${baseline} L${x(segment[0]?.index ?? 0)},${baseline} Z`}
                      fill={areaFill(entry.color)}
                      stroke="none"
                    />
                  ))
                : null,
            )}

            <line
              x1={0}
              x2={plotWidth}
              y1={baseline}
              y2={baseline}
              className="stroke-line-2"
              strokeWidth={1}
            />

            {visibleBands.map((band) =>
              bandSegments(band.values).map((segment, index) => (
                <path
                  key={`${band.id}-${index}`}
                  d={bandPath(segment, x, y)}
                  fill={areaFill(band.color)}
                  stroke={band.color}
                  strokeWidth={1.5}
                  data-series={band.id}
                />
              )),
            )}

            {reduced.map((entry) =>
              splitSegments(entry.points).map((segment, index) => (
                <path
                  key={`${entry.id}-${index}`}
                  d={linePath(segment, x, y)}
                  fill="none"
                  stroke={entry.color}
                  strokeWidth={entry.dashed === true ? 1.5 : 2.25}
                  strokeDasharray={entry.dashed === true ? '5 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  data-series={entry.id}
                />
              )),
            )}

            {reference === undefined || Number.isNaN(Number(reference.value)) ? null : (
              <g>
                <line
                  x1={0}
                  x2={plotWidth}
                  y1={y(Number(reference.value))}
                  y2={y(Number(reference.value))}
                  stroke={reference.color}
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                />
                <text
                  x={endLabels ? plotWidth + 8 : plotWidth - 4}
                  y={
                    endLabels
                      ? y(Number(reference.value)) + referenceNudge
                      : y(Number(reference.value)) + 14
                  }
                  dominantBaseline={endLabels ? 'middle' : undefined}
                  textAnchor={endLabels ? 'start' : 'end'}
                  className="tabular text-[0.71875rem] font-semibold"
                  fill={reference.color}
                >
                  {reference.label}
                </text>
              </g>
            )}

            {placedMarkers.map((marker) => (
              <circle
                key={marker.id}
                cx={x(marker.index)}
                cy={y(marker.numeric)}
                r={4}
                fill={marker.color}
                stroke="var(--color-panel)"
                strokeWidth={1.5}
                data-marker={marker.id}
              >
                <title>{marker.label}</title>
              </circle>
            ))}

            {endDot
              ? (() => {
                  const last = reduced.at(-1);
                  const point = last?.points.at(-1);
                  const value = point === undefined ? null : Number(point.value);
                  if (last === undefined || value === null || Number.isNaN(value))
                    return null;
                  return (
                    <circle
                      cx={x(last.points.length - 1)}
                      cy={y(value)}
                      r={4.5}
                      fill={last.color}
                      stroke="var(--color-panel)"
                      strokeWidth={1.5}
                      data-end-dot
                    />
                  );
                })()
              : null}

            {endLabels
              ? reduced.map((entry) => {
                  if (endLabelSeries !== undefined && !endLabelSeries.includes(entry.id))
                    return null;
                  const point = entry.points.at(-1);
                  const value = point === undefined ? null : Number(point.value);
                  if (point === undefined || value === null || Number.isNaN(value))
                    return null;
                  const text =
                    valueFormat === 'money'
                      ? hiddenValues
                        ? '•••••'
                        : compactEndLabels
                          ? `R$ ${formatCompact(point.value).body}`
                          : formatMoney(point.value).body.replace(/^R\$\s?/, '')
                      : formatPercent(point.value, { signed: true }).text;
                  return (
                    <text
                      key={`${entry.id}-end`}
                      x={plotWidth + 8}
                      y={y(value) + seriesNudge(y(value))}
                      dominantBaseline="middle"
                      className="tabular text-[0.71875rem] font-semibold"
                      fill={entry.dashed === true ? 'var(--color-ink-2)' : entry.color}
                      data-end-label={entry.id}
                    >
                      {text}
                    </text>
                  );
                })
              : null}

            {hover === null ? null : (
              <line
                x1={hover.x}
                x2={hover.x}
                y1={0}
                y2={plotHeight}
                className="stroke-ink-3"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}

            {xTickIndexes.map((index) => {
              const date = dates[index];
              if (date === undefined) return null;
              return (
                <text
                  key={date}
                  data-axis="x"
                  x={x(index)}
                  y={plotHeight + 16}
                  textAnchor={
                    index === 0 ? 'start' : index === dates.length - 1 ? 'end' : 'middle'
                  }
                  className="tabular fill-ink-3 text-label"
                >
                  {xTickLabel(date)}
                </text>
              );
            })}
          </g>
        </svg>

        <ChartDataTable
          caption={ariaLabel}
          rowLabels={dates.map((date) => tooltipDateLabel(date))}
          columns={[
            ...visibleSeries.map((entry) => ({
              id: entry.id,
              label: entry.label,
              values: dates.map((_, index) => entry.points[index]?.value ?? null),
            })),
            ...visibleBands.map((band) => ({
              id: band.id,
              label: band.label,
              values: dates.map((_, index) => band.values[index]?.amount ?? null),
            })),
          ]}
          format={valueFormat}
        />

        {hover === null || hovered === undefined ? null : (
          <ChartTooltip
            date={tooltipDateLabel(hovered)}
            side={side}
            left={hover.x + MARGIN.left}
            entries={[
              ...visibleBands.map((band) => ({
                id: band.id,
                label: band.label,
                color: band.color,
                value:
                  band.values[hover.index]?.amount ??
                  band.values[hover.index]?.to ??
                  null,
              })),
              ...visibleSeries.map((entry) => ({
                id: entry.id,
                label: entry.label,
                color: entry.color,
                value: entry.points[hover.index]?.value ?? null,
              })),
              // A marca daquele dia entra na dica: é onde o "comprei a 35,10"
              // aparece escrito, em vez de só como um ponto sobre a linha.
              ...placedMarkers
                .filter((marker) => marker.index === hover.index)
                .map((marker) => ({
                  id: marker.id,
                  label: marker.label,
                  color: marker.color,
                  value: marker.value,
                })),
            ]}
            valueFormat={valueFormat}
          />
        )}
      </div>

      <div
        className={`flex-wrap items-center gap-x-4 gap-y-1 ${legend ? 'flex' : 'hidden'}`}
      >
        <ChartLegend
          entries={[
            ...bands.map((band) => {
              const last = [...band.values]
                .reverse()
                .find((value) => (value.amount ?? value.to) !== null);
              const amount = last === undefined ? null : (last.amount ?? last.to ?? null);
              return {
                id: band.id,
                label: band.label,
                color: band.color,
                swatch: 'square' as const,
                value:
                  legendValues?.[band.id] ??
                  (amount === null ? undefined : band.signed === true ? (
                    <MoneyChange value={amount} />
                  ) : (
                    <Money value={amount} />
                  )),
              };
            }),
            ...series.map((entry) => {
              const last = [...entry.points]
                .reverse()
                .find((point) => point.value !== null);
              return {
                id: entry.id,
                label: entry.label,
                color: entry.color,
                dashed: entry.dashed === true,
                swatch: 'line' as const,
                value:
                  legendValues?.[entry.id] ??
                  (last === undefined ? undefined : valueFormat === 'money' ? (
                    <Money value={last.value} />
                  ) : (
                    <span
                      style={entry.dashed === true ? undefined : { color: entry.color }}
                    >
                      <Percent value={last.value} signed />
                    </span>
                  )),
              };
            }),
          ]}
          isVisible={isVisible}
          onToggle={toggleSeries}
        />

        {/* Marca e referência entram na legenda como explicação, e não como
            controle: esconder "Compras" esconderia os pontos sem esconder
            nenhuma série, e a legenda passaria a prometer o que não faz. */}
        {placedMarkers.length === 0 ? null : (
          <span className="flex items-center gap-2 text-[0.8125rem] text-ink-2">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-xs"
              style={{ backgroundColor: placedMarkers[0]?.color }}
            />
            {markerLegend ?? 'Marcas'}
            <span className="tabular font-semibold text-ink">{placedMarkers.length}</span>
          </span>
        )}

        {reference === undefined || reference.hideLegend === true ? null : (
          <span className="flex items-center gap-1.5 text-[0.8125rem] text-ink-2">
            <span
              aria-hidden="true"
              className="inline-block h-0 w-4 border-t-2 border-dashed"
              style={{ borderColor: reference.color }}
            />
            {reference.legend ?? reference.label}
            {reference.legendValue === undefined ? null : (
              <span className="tabular font-semibold text-ink">
                {reference.legendValue}
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  );
};

type TooltipEntry = {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly value: string | null;
};

/**
 * A dica. Fica fora do SVG, em um `div`, porque texto em HTML herda a fonte e o
 * tema sem repetir nada — e porque dentro do SVG ela seria cortada pelo
 * `viewBox` ao se aproximar da borda.
 */
const ChartTooltip = ({
  date,
  entries,
  side,
  left,
  valueFormat,
}: {
  readonly date: string;
  readonly entries: readonly TooltipEntry[];
  readonly side: 'left' | 'right';
  readonly left: number;
  readonly valueFormat: 'money' | 'percent';
}): React.ReactElement => (
  <div role="status" className="pointer-events-none absolute top-2 right-0 left-0 h-0">
    <div
      className="absolute top-0 w-[13.75rem] rounded-control border border-line bg-panel p-2 shadow-lg"
      style={side === 'right' ? { left } : { right: '0.75rem' }}
    >
      <p className="tabular mb-1 text-label text-ink-3">{date}</p>
      {entries.map((entry) => (
        <p
          key={entry.id}
          className="flex items-center justify-between gap-3 text-[0.8125rem]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-xs"
              style={{ backgroundColor: entry.color }}
            />
            <span className="truncate text-ink-2">{entry.label}</span>
          </span>
          {valueFormat === 'money' ? (
            <Money value={entry.value} />
          ) : (
            <Percent value={entry.value} signed />
          )}
        </p>
      ))}
    </div>
  </div>
);

/**
 * A legenda é o controle de visibilidade. Um clique isola a série — é o gesto
 * de "quero ver só esta" —, e um clique com Alt esconde só ela, que é o gesto
 * de "esta está atrapalhando". A dica de cada item diz isso em palavras.
 */
const ChartLegend = ({
  entries,
  isVisible,
  onToggle,
}: {
  readonly entries: readonly {
    readonly id: string;
    readonly label: string;
    readonly color: string;
    readonly dashed?: boolean;
    readonly swatch?: 'square' | 'line';
    readonly value?: React.ReactNode;
  }[];
  readonly isVisible: (id: string) => boolean;
  readonly onToggle: (id: string, isolate: boolean) => void;
}): React.ReactElement => (
  <ul className="flex flex-wrap gap-x-6 gap-y-1">
    {entries.map((entry) => (
      <li key={entry.id}>
        <button
          type="button"
          aria-pressed={isVisible(entry.id)}
          title="Clique para isolar a série; Alt+clique para escondê-la"
          className={`flex cursor-pointer items-center gap-2 text-[0.8125rem] ${
            isVisible(entry.id) ? 'text-ink-2' : 'text-ink-3 line-through'
          }`}
          onClick={(event) => onToggle(entry.id, !event.altKey)}
        >
          {/* Bandas são quadrados, linhas são traços — e o traço do benchmark
              é tracejado lá e aqui, senão a legenda não identifica a linha. */}
          {entry.swatch === 'square' ? (
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-xs"
              style={{ backgroundColor: entry.color }}
            />
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-0 w-4 border-t-2"
              style={{
                borderColor: entry.color,
                borderStyle: entry.dashed === true ? 'dashed' : 'solid',
              }}
            />
          )}
          {entry.label}
          {entry.value === undefined ? null : (
            <span className="font-semibold text-ink">{entry.value}</span>
          )}
        </button>
      </li>
    ))}
  </ul>
);
