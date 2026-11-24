import { ALL_SCOPE } from './scope.js';

/**
 * NAV-01 · Todo caminho do app é montado aqui.
 *
 * Dois livros, uma barra lateral. A URL diz a tela e a carteira:
 *
 * - `/` é a Visão geral de Finanças;
 * - as telas de Finanças são planas: `/lancamentos`, `/contas`, `/cartoes`,
 *   `/recorrentes`, `/categorias`, e os detalhes `/contas/<id>`, `/cartoes/<id>`;
 * - as telas de Investimentos moram sob a carteira:
 *   `/carteiras/<todas|apelido>/<tela>` (a Visão geral de Investimentos é
 *   `/carteiras/<escopo>/visao-geral`) e a página do ativo em
 *   `/carteiras/<escopo>/ativos/<apelido>`;
 * - `/configuracoes`.
 *
 * Nenhum componente escreve um caminho à mão. Tela, carteira e período vivem na
 * URL: voltar, favoritos e nova aba preservam a seleção.
 */

export const FLOW_SCREENS = [
  'lancamentos',
  'contas',
  'cartoes',
  'recorrentes',
  'categorias',
] as const;
export type FlowScreen = (typeof FLOW_SCREENS)[number];

export const PORTFOLIOS_ROOT = '/carteiras';

export const routes = {
  /** A Visão geral de Finanças. */
  home: (): string => '/',
  settings: (): string => '/configuracoes',
  /** Uma tela de Investimentos no escopo (`todas` ou o apelido). */
  portfolio: (scope: string = ALL_SCOPE, screen = 'visao-geral'): string =>
    `${PORTFOLIOS_ROOT}/${scope}/${screen}`,
  /** A Visão geral de Investimentos. */
  investments: (scope: string = ALL_SCOPE): string =>
    `${PORTFOLIOS_ROOT}/${scope}/visao-geral`,
  asset: (scope: string, slug: string): string =>
    `${PORTFOLIOS_ROOT}/${scope}/ativos/${encodeURIComponent(slug)}`,
} as const;

export type Place =
  | { readonly kind: 'home' }
  | { readonly kind: 'flow'; readonly screen: FlowScreen; readonly detail?: string }
  | {
      readonly kind: 'portfolios';
      readonly scope: string;
      /** `visao-geral`, `posicoes`, `estrategia`… ou `ativo` na página de um ativo. */
      readonly screen: string;
    }
  | { readonly kind: 'settings' }
  | { readonly kind: 'unknown' };

const isFlowScreen = (value: string | undefined): value is FlowScreen =>
  (FLOW_SCREENS as readonly string[]).includes(value ?? '');

/** Onde a URL de agora está. Caminho desconhecido dá `unknown`. */
export const placeForPath = (pathname: string, _search = ''): Place => {
  const parts = pathname.split('/').filter((part) => part !== '');
  const first = parts[0];

  if (first === undefined) return { kind: 'home' };
  if (isFlowScreen(first)) {
    return parts[1] === undefined
      ? { kind: 'flow', screen: first }
      : { kind: 'flow', screen: first, detail: decodeURIComponent(parts[1]) };
  }
  if (first === 'carteiras') {
    const scope = parts[1] ?? ALL_SCOPE;
    return {
      kind: 'portfolios',
      scope,
      screen: parts[2] === 'ativos' ? 'ativo' : (parts[2] ?? 'visao-geral'),
    };
  }
  if (first === 'configuracoes') return { kind: 'settings' };
  return { kind: 'unknown' };
};

/**
 * O item da barra lateral que fica destacado para o lugar (NAV-06). Os ids são
 * únicos entre os dois grupos: a Visão geral de Investimentos é `inv-visao-geral`.
 */
export const navIdForPlace = (place: Place): string | null => {
  switch (place.kind) {
    case 'home':
      return 'visao-geral';
    case 'flow':
      return place.screen;
    case 'portfolios':
      // A página do ativo pertence a Posições.
      if (place.screen === 'ativo') return 'posicoes';
      return place.screen === 'visao-geral' ? 'inv-visao-geral' : place.screen;
    case 'settings':
      return 'configuracoes';
    case 'unknown':
      return null;
  }
};
