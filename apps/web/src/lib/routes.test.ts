import { describe, expect, it } from 'vitest';

import { navIdForPlace, placeForPath, routes } from './routes.js';

describe('rotas dos dois livros (NAV-01)', () => {
  it('monta os caminhos de Finanças e de Investimentos', () => {
    expect(routes.home()).toBe('/');
    expect(routes.investments()).toBe('/carteiras/todas/visao-geral');
    expect(routes.investments('longo-prazo')).toBe('/carteiras/longo-prazo/visao-geral');
    expect(routes.portfolio('longo-prazo', 'posicoes')).toBe(
      '/carteiras/longo-prazo/posicoes',
    );
    expect(routes.portfolio('longo-prazo', 'movimentacoes')).toBe(
      '/carteiras/longo-prazo/movimentacoes',
    );
    expect(routes.asset('longo-prazo', 'divo11')).toBe(
      '/carteiras/longo-prazo/ativos/divo11',
    );
    expect(routes.settings()).toBe('/configuracoes');
  });

  it('nenhum caminho carrega o prefixo de uma área antiga', () => {
    const paths = [
      routes.home(),
      routes.investments('x'),
      routes.portfolio('x', 'estrategia'),
      routes.asset('x', 'y'),
      routes.settings(),
    ];
    for (const path of paths)
      expect(path).not.toMatch(/\/(geral|financas|investimentos)\b/u);
  });

  it('a raiz é a Visão geral de Finanças, sem escopo', () => {
    expect(placeForPath('/', '')).toEqual({ kind: 'home' });
    expect(placeForPath('/', '?escopo=fluxo')).toEqual({ kind: 'home' });
  });

  it('lê as telas de Finanças, os detalhes e as de carteira', () => {
    expect(placeForPath('/lancamentos')).toEqual({ kind: 'flow', screen: 'lancamentos' });
    expect(placeForPath('/contas/abc')).toEqual({
      kind: 'flow',
      screen: 'contas',
      detail: 'abc',
    });
    expect(placeForPath('/carteiras/reserva/estrategia')).toEqual({
      kind: 'portfolios',
      scope: 'reserva',
      screen: 'estrategia',
    });
    expect(placeForPath('/carteiras/reserva')).toEqual({
      kind: 'portfolios',
      scope: 'reserva',
      screen: 'visao-geral',
    });
    expect(placeForPath('/carteiras/reserva/ativos/divo11')).toEqual({
      kind: 'portfolios',
      scope: 'reserva',
      screen: 'ativo',
    });
    expect(placeForPath('/configuracoes')).toEqual({ kind: 'settings' });
  });

  it('rotas antigas e inexistentes não são lugar nenhum', () => {
    for (const path of [
      '/geral',
      '/financas/contas',
      '/investimentos/todas/posicoes',
      '/nada',
    ]) {
      expect(placeForPath(path)).toEqual({ kind: 'unknown' });
    }
  });

  it('cada visão geral destaca o próprio item da barra (NAV-06)', () => {
    expect(navIdForPlace(placeForPath('/'))).toBe('visao-geral');
    expect(navIdForPlace(placeForPath('/carteiras/todas/visao-geral'))).toBe(
      'inv-visao-geral',
    );
    expect(navIdForPlace(placeForPath('/contas/abc'))).toBe('contas');
    expect(navIdForPlace(placeForPath('/carteiras/reserva/ativos/divo11'))).toBe(
      'posicoes',
    );
    expect(navIdForPlace(placeForPath('/nada'))).toBeNull();
  });
});
