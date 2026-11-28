import type { MarketHealth, Settings } from '@patrimonio/contracts';
import axe from 'axe-core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SectionId } from '../lib/settings.js';

import { PreferencesProvider } from '../components/preferences.js';
import type { Resource, ResourceState } from '../lib/use_resource.js';
import { SettingsView } from './settings/index.js';

const api = vi.hoisted(() => ({
  runBackup: vi.fn(),
  restoreBackup: vi.fn(),
  refreshMarket: vi.fn(),
}));

const registers = vi.hoisted(() => ({
  createPortfolio: vi.fn(),
  updatePortfolio: vi.fn(),
  deletePortfolio: vi.fn(),
  reorderPortfolios: vi.fn(),
  archivePortfolio: vi.fn(),
}));

vi.mock('../api/registers.js', () => registers);
vi.mock('../api/settings.js', () => ({
  fetchSettings: vi.fn(),
  runBackup: api.runBackup,
  restoreBackup: api.restoreBackup,
}));
vi.mock('../api/market.js', () => ({
  fetchMarketHealth: vi.fn(),
  refreshMarket: api.refreshMarket,
}));

const LONGO = '0191e5a0-0000-7000-8000-00000000e001';
const IMOVEL = '0191e5a0-0000-7000-8000-00000000e002';

const settings: Settings = {
  portfolios: [
    {
      id: LONGO,
      name: 'Longo prazo',
      benchmark: { value: 'CDI', name: 'CDI' },
      strategy_categories: 5,
      goal: 'Independência financeira',
      blocking: { transactions: 41, assets: 9 },
      value: '125000.50',
      updated_at: '2026-04-01T10:00:00.000Z',
    },
    {
      id: IMOVEL,
      name: 'Entrada do imóvel',
      benchmark: null,
      strategy_categories: 0,
      goal: null,
      blocking: { transactions: 0, assets: 0 },
      value: null,
      updated_at: '2026-04-02T10:00:00.000Z',
    },
  ],
  archived_portfolios: [{ id: 'a', name: 'Viagem 2024', archived_on: '2026-03-04' }],
  ledger_defaults: {
    undo_window_seconds: 8,
    jcp_withholding_pct: '15',
    settlement: [
      { label: 'Ações e FIIs', business_days: 2 },
      { label: 'Tesouro', business_days: 1 },
      { label: 'RF bancária', business_days: 0 },
    ],
    editable: false,
  },
  backup: {
    enabled: true,
    last_success_at: '2026-10-08T06:01:00Z',
    last_failure: null,
    pending: false,
    files: [
      {
        name: 'patrimonio-2026-10-08-s051.dump.age',
        taken_on: '2026-10-08',
        kind: 'daily',
        bytes: 5_452_595,
        schema_version: '051',
        entries: 1_284,
        portfolios: 3,
      },
      {
        name: 'patrimonio-2026-10-04-s051.dump.age',
        taken_on: '2026-10-04',
        kind: 'weekly',
        bytes: 5_300_000,
        schema_version: '051',
        entries: null,
        portfolios: null,
      },
    ],
  },
};

const catalog = (
  key: MarketHealth['catalogs'][number]['key'],
  total: number,
): MarketHealth['catalogs'][number] => ({
  key,
  total,
  last_loaded: total === 0 ? null : '2026-10-07T18:00:00Z',
  state: total === 0 ? 'pending' : 'loaded',
});

const health: MarketHealth = {
  reference_date: '2026-10-07',
  catalogs: [
    catalog('institutions', 312),
    catalog('instruments', 1840),
    catalog('treasury', 0),
    catalog('indices', 5200),
    catalog('price_history', 0),
  ],
  demo: { portfolios: 0, assets: 0, institutions: 0 },
  sources: [
    {
      source: 'brapi',
      kind: 'quotes',
      status: 'ok',
      last_run: {
        id: 'r1',
        source: 'brapi',
        kind: 'quotes',
        reference_date: '2026-10-07',
        started_at: '2026-10-07T18:00:00Z',
        finished_at: '2026-10-07T18:02:00Z',
        ok: true,
        source_kind: 'primary',
        requests: 3,
        items: 24,
        missing: 2,
        error: null,
        detail: null,
      },
      coverage: { items: 24, missing: 2 },
      budget: {
        used: 40,
        ceiling: 15000,
        remaining: 14960,
        warning: false,
        exceeded: false,
      },
    },
  ],
  recent_failures: [
    {
      id: 'r0',
      source: 'brapi',
      kind: 'quotes',
      reference_date: '2026-10-04',
      started_at: '2026-10-04T18:00:00Z',
      finished_at: '2026-10-04T18:00:09Z',
      ok: false,
      source_kind: null,
      requests: 1,
      items: 0,
      missing: 0,
      error: 'brapi respondeu 503',
      detail: null,
    },
  ],
  missing_prices: [
    {
      asset_id: 'k',
      ticker: 'KNRI11',
      last_price_date: '2026-10-04',
      last_price: '100.00',
    },
  ],
};

const resource = <T,>(
  state: ResourceState<T>,
  reload: () => void = vi.fn(),
): Resource<T> => ({
  state,
  pending: false,
  reload,
});

const montar = (
  options: {
    readonly settings?: ResourceState<Settings>;
    readonly market?: ResourceState<MarketHealth>;
    readonly reload?: () => void;
    readonly section?: SectionId;
  } = {},
) =>
  render(
    <PreferencesProvider storage={null}>
      <SettingsView
        settings={resource(
          options.settings ?? { kind: 'ready', value: settings },
          options.reload,
        )}
        market={resource(options.market ?? { kind: 'ready', value: health })}
        section={options.section ?? 'carteiras'}
        onSection={vi.fn()}
      />
    </PreferencesProvider>,
  );

beforeEach(() => {
  api.runBackup.mockReset();
  api.restoreBackup.mockReset();
  api.refreshMarket.mockReset();
  for (const mock of Object.values(registers)) mock.mockReset();
});

describe('SettingsView', () => {
  it('o menu lista as cinco subtelas na ordem pedida e só a atual é desenhada', () => {
    montar({ section: 'exibicao' });

    const menu = within(
      screen.getByRole('navigation', { name: 'Seções de configuração' }),
    );
    expect(menu.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Exibição',
      'Contas e cartões',
      'Carteiras',
      'Dados de mercado',
      'Dados e backup',
    ]);
    expect(
      menu.getByRole('button', { name: 'Exibição' }).getAttribute('aria-current'),
    ).toBe('true');
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Exibição']);
  });

  it('a carteira mostra o conteúdo que será excluído com ela, sem benchmark nem objetivo', () => {
    montar();

    const carteiras = within(screen.getByRole('table', { name: 'Carteiras abertas' }));

    const longo = carteiras.getByRole('row', { name: /Longo prazo/ });
    expect(within(longo).getByText('41')).toBeTruthy();
    expect(within(longo).getByText('9')).toBeTruthy();

    const imovel = carteiras.getByRole('row', { name: /Entrada do imóvel/ });
    expect(within(imovel).getByText('sem estratégia')).toBeTruthy();
    expect(carteiras.queryByRole('columnheader', { name: 'Benchmark' })).toBeNull();
    expect(carteiras.getByRole('columnheader', { name: 'Objetivo' })).toBeTruthy();
    expect(screen.getByText('1 arquivada')).toBeTruthy();
    expect(screen.getByText(/Viagem 2024/)).toBeTruthy();
  });

  it('criar carteira abre o modal e grava só o nome, sem campo de benchmark', async () => {
    const user = userEvent.setup();
    registers.createPortfolio.mockResolvedValue({});
    montar();

    await user.click(screen.getByRole('button', { name: 'Nova carteira' }));
    const dialog = screen.getByRole('dialog', { name: 'Nova carteira' });

    await user.type(within(dialog).getByLabelText('Nome'), 'Viagem 2027');
    expect(within(dialog).queryByLabelText('Benchmark')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: /Salvar/ }));

    expect(registers.createPortfolio).toHaveBeenCalledWith({ name: 'Viagem 2027' });
  });

  it('carteira sem nome não é enviada, e o erro aparece no campo', async () => {
    const user = userEvent.setup();
    montar();

    await user.click(screen.getByRole('button', { name: 'Nova carteira' }));
    const dialog = screen.getByRole('dialog', { name: 'Nova carteira' });
    await user.click(within(dialog).getByRole('button', { name: /Salvar/ }));

    expect(within(dialog).getByText('Dê um nome à carteira.')).toBeTruthy();
    expect(registers.createPortfolio).not.toHaveBeenCalled();
  });

  it('excluir carteira com movimentações exclui tudo, depois do aviso e de dois checks', async () => {
    const user = userEvent.setup();
    registers.deletePortfolio.mockResolvedValue({});
    montar();

    await user.click(screen.getByRole('button', { name: 'Renomear Longo prazo' }));
    await user.click(screen.getByRole('button', { name: /Excluir carteira/ }));

    const dialog = screen.getByRole('dialog', { name: /Excluir Longo prazo\?/ });
    expect(within(dialog).getByText(/tudo será apagado junto/)).toBeTruthy();
    expect(within(dialog).getByText(/41 movimentações, 9 ativos/)).toBeTruthy();
    expect(within(dialog).queryByRole('radio')).toBeNull();

    const confirm = within(dialog).getByRole('button', {
      name: 'Excluir carteira e tudo nela',
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    // Só o nome não basta...
    await user.type(within(dialog).getByLabelText(/Digite Longo prazo/), 'Longo prazo');
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    // ...nem só o aceite: os dois juntos destravam o botão.
    await user.click(within(dialog).getByRole('checkbox', { name: /Entendo/ }));
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    await user.click(confirm);
    await user.click(await screen.findByRole('button', { name: 'Sim, excluir' }));

    expect(registers.deletePortfolio).toHaveBeenCalledWith(
      LONGO,
      { confirm_name: 'Longo prazo', transactions: 'delete' },
      '2026-04-01T10:00:00.000Z',
    );
  });

  it('a tabela mostra valor, ativos, estratégia e objetivo, e reordena pelo teclado (CFG-04)', async () => {
    const user = userEvent.setup();
    registers.reorderPortfolios.mockResolvedValue({});
    const reload = vi.fn();
    montar({ reload });

    const longo = screen.getByRole('row', { name: /Longo prazo/ });
    expect(within(longo).getByText('R$ 125.000,50')).toBeTruthy();
    expect(within(longo).getByText('Independência financeira')).toBeTruthy();
    expect(within(longo).getByText('5 classes')).toBeTruthy();

    // A alça sobe e desce pelas setas: o resto da ordem não muda.
    const alca = screen.getByRole('button', { name: /^Reordenar Entrada do imóvel/ });
    alca.focus();
    await user.keyboard('{ArrowUp}');
    expect(registers.reorderPortfolios).toHaveBeenCalledWith([IMOVEL, LONGO]);
  });

  it('arquivar tira a carteira da lista e reativar a devolve, sem apagar nada (CFG-04)', async () => {
    const user = userEvent.setup();
    registers.archivePortfolio.mockResolvedValue({});
    montar();

    await user.click(screen.getByRole('button', { name: 'Arquivar Longo prazo' }));
    expect(registers.archivePortfolio).toHaveBeenCalledWith(LONGO, true);

    await user.click(screen.getByRole('button', { name: 'Reativar Viagem 2024' }));
    expect(registers.archivePortfolio).toHaveBeenCalledWith('a', false);
  });

  it('a recusa do servidor ao reordenar aparece na tela, não some (CFG-06)', async () => {
    const user = userEvent.setup();
    registers.reorderPortfolios.mockRejectedValue(
      new Error('A ordem mudou em outra aba.'),
    );
    montar();

    screen.getByRole('button', { name: /^Reordenar Longo prazo/ }).focus();
    await user.keyboard('{ArrowDown}');
    expect((await screen.findByRole('alert')).textContent).toContain(
      'A ordem mudou em outra aba.',
    );
  });

  it('dados de mercado mostram cobertura, falha com a mensagem e os papéis sem preço', () => {
    const base = health.sources[0]!;
    const failing = {
      ...base,
      source: 'bcb',
      kind: 'indices',
      status: 'failing',
      last_run: {
        ...base.last_run!,
        id: 'r2',
        source: 'bcb',
        kind: 'indices',
        ok: false,
        error: 'bcb respondeu 503',
      },
      coverage: { items: 0, missing: 0 },
    } as MarketHealth['sources'][number];

    montar({
      section: 'dados-de-mercado',
      market: { kind: 'ready', value: { ...health, sources: [base, failing] } },
    });

    const row = within(
      screen.getByRole('table', { name: 'Situação de cada fonte' }),
    ).getByRole('row', { name: /Cotações/ });
    expect(within(row).getByText('2 sem preço')).toBeTruthy();

    const fontes = within(screen.getByRole('table', { name: 'Situação de cada fonte' }));
    expect(fontes.getByText('falhando')).toBeTruthy();
    expect(screen.getByText(/bcb respondeu 503/)).toBeTruthy();

    expect(screen.getByText(/ativo sem cotação do dia/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Definir preço de KNRI11' })).toBeTruthy();
  });

  it('os catálogos mostram registros e dizem quais ainda estão pendentes', () => {
    montar({ section: 'dados-de-mercado' });

    const catalogos = within(
      screen.getByRole('table', { name: 'Catálogos de referência' }),
    );
    expect(catalogos.getByRole('row', { name: /Instituições.*312/ })).toBeTruthy();
    expect(
      catalogos.getByRole('row', { name: /Instrumentos listados.*1840/ }),
    ).toBeTruthy();
    expect(catalogos.getAllByText('pendente').length).toBe(2);
  });

  it('sem dado de demonstração, não há aviso', () => {
    montar({ section: 'dados-de-mercado' });

    expect(screen.queryByText('Dados de demonstração')).toBeNull();
  });

  it('com dado de demonstração, o aviso diz o quê e como remover', () => {
    montar({
      section: 'dados-de-mercado',
      market: {
        kind: 'ready',
        value: { ...health, demo: { portfolios: 4, assets: 37, institutions: 8 } },
      },
    });

    expect(screen.getByText('Dados de demonstração')).toBeTruthy();
    expect(screen.getByText(/4 carteiras, 37 ativos, 8 instituições/)).toBeTruthy();
    expect(screen.getByText('pnpm demo:remove')).toBeTruthy();
  });

  it('a leitura de mercado que falha não vira "nenhuma fonte": mostra o erro e deixa tentar de novo', () => {
    montar({
      section: 'dados-de-mercado',
      market: { kind: 'error', error: new Error('api fora do ar') },
    });

    expect(screen.getByRole('alert').textContent).toMatch(/api fora do ar/);
    expect(screen.queryByText('Nenhuma fonte registrou coleta ainda.')).toBeNull();
  });

  it('há um só "Atualizar agora": pede o reset completo e avisa', async () => {
    api.refreshMarket.mockResolvedValue({
      job_id: 'j',
      already_queued: false,
      requested_at: '2026-10-20T13:51:07.000Z',
    });
    montar({ section: 'dados-de-mercado' });

    expect(screen.getAllByRole('button', { name: /Atualizar/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: /Atualizar agora/ }));

    // MER-03: confirmação curta antes de recoletar o histórico.
    const dialog = screen.getByRole('dialog', { name: 'Atualizar tudo agora?' });
    expect(within(dialog).getByText(/pode demorar/)).toBeTruthy();
    expect(api.refreshMarket).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Atualizar agora' }),
    );

    expect(api.refreshMarket).toHaveBeenCalledTimes(1);
    expect(api.refreshMarket).toHaveBeenCalledWith();
    expect((await screen.findByRole('status')).textContent).toMatch(/Atualização pedida/);
  });

  it('falha do IBOV/IFIX avisa, mas não torna o estado geral "falhando" (MER-01)', () => {
    const cotacoes = health.sources.find((source) => source.source === 'cotacoes');
    const base = cotacoes ?? health.sources[0]!;
    montar({
      section: 'dados-de-mercado',
      market: {
        kind: 'ready',
        value: {
          ...health,
          sources: [
            ...health.sources.filter((source) => source.source !== 'cotacoes'),
            {
              ...base,
              source: 'cotacoes',
              kind: 'indices',
              status: 'failing',
              last_run: {
                ...(base.last_run ?? health.recent_failures[0]!),
                ok: false,
                error: 'IFIX fora do ar',
                finished_at: '2026-10-20T13:00:00Z',
              },
            },
          ],
        },
      },
    });

    expect(screen.getByRole('note', { name: '' }).textContent).toMatch(
      /IBOV\/IFIX falhou/,
    );
    expect(screen.queryByText(/dados? falhando/)).toBeNull();
  });

  it('a tabela de backups mostra data, tipo, tamanho e situação, e a retenção é só texto (BKP-01)', async () => {
    montar({ section: 'dados-e-backup' });

    await userEvent.click(screen.getByRole('button', { name: 'Escolher backup' }));
    const tabela = within(screen.getByRole('table', { name: 'Backups guardados' }));
    const diario = tabela.getByRole('row', { name: /08\/10\/2026/ });
    expect(within(diario).getByText('Diário')).toBeTruthy();
    expect(within(diario).getByText('5,2 MB')).toBeTruthy();
    expect(within(diario).getByText('verificado')).toBeTruthy();
    expect(
      within(tabela.getByRole('row', { name: /04\/10\/2026/ })).getByText('Semanal'),
    ).toBeTruthy();
    expect(screen.getByText(/7 diários, 4 semanais e 6 mensais/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Restaurar o backup de/ })).toHaveLength(
      2,
    );
  });

  it('BKP-03 · Restaurar mostra o conteúdo e o aviso, e só libera com a chave e a palavra RESTAURAR', async () => {
    const user = userEvent.setup();
    montar({ section: 'dados-e-backup' });

    await user.click(screen.getByRole('button', { name: 'Escolher backup' }));
    await user.click(
      screen.getByRole('button', { name: 'Restaurar o backup de 2026-10-08' }),
    );
    expect(screen.getByText(/substitui todos os dados atuais/)).toBeTruthy();
    expect(screen.getByText(/esquema 051/)).toBeTruthy();
    expect(screen.getByText(/1\.284 movimentações e 3 carteiras/)).toBeTruthy();
    const confirmar = screen.getByRole('button', { name: 'Restaurar agora' });
    expect((confirmar as HTMLButtonElement).disabled).toBe(true);

    await user.type(
      screen.getByLabelText(/Chave privada do backup/),
      'AGE-SECRET-KEY-1ABCDEF',
    );
    await user.type(screen.getByLabelText(/Digite RESTAURAR/), 'restaurar');
    expect((confirmar as HTMLButtonElement).disabled).toBe(true);
    await user.clear(screen.getByLabelText(/Digite RESTAURAR/));
    await user.type(screen.getByLabelText(/Digite RESTAURAR/), 'RESTAURAR');
    expect((confirmar as HTMLButtonElement).disabled).toBe(false);
    expect(api.restoreBackup).not.toHaveBeenCalled();
  });

  it('BKP-03 · Restaurar envia o backup e a chave, e mostra o backup de segurança', async () => {
    api.restoreBackup.mockResolvedValue({
      safety_backup: 'patrimonio-2026-11-16-manual-1230-s053.dump.age',
      message: 'Backup restaurado.',
    });
    const user = userEvent.setup();
    montar({ section: 'dados-e-backup' });

    await user.click(screen.getByRole('button', { name: 'Escolher backup' }));
    await user.click(
      screen.getByRole('button', { name: 'Restaurar o backup de 2026-10-08' }),
    );
    await user.type(
      screen.getByLabelText(/Chave privada do backup/),
      'AGE-SECRET-KEY-1ABCDEF',
    );
    await user.type(screen.getByLabelText(/Digite RESTAURAR/), 'RESTAURAR');
    await user.click(screen.getByRole('button', { name: 'Restaurar agora' }));

    expect(api.restoreBackup).toHaveBeenCalledWith({
      name: 'patrimonio-2026-10-08-s051.dump.age',
      identity: 'AGE-SECRET-KEY-1ABCDEF',
    });
    expect(await screen.findByText(/Backup restaurado\./)).toBeTruthy();
    expect(screen.getByText(/patrimonio-2026-11-16-manual-1230/)).toBeTruthy();
  });

  it('BKP-03 · falha na restauração mostra o motivo e mantém o diálogo aberto', async () => {
    api.restoreBackup.mockRejectedValue(
      new Error('Backup do esquema 060 é mais novo que o do app (053).'),
    );
    const user = userEvent.setup();
    montar({ section: 'dados-e-backup' });

    await user.click(screen.getByRole('button', { name: 'Escolher backup' }));
    await user.click(
      screen.getByRole('button', { name: 'Restaurar o backup de 2026-10-08' }),
    );
    await user.type(
      screen.getByLabelText(/Chave privada do backup/),
      'AGE-SECRET-KEY-1ABCDEF',
    );
    await user.type(screen.getByLabelText(/Digite RESTAURAR/), 'RESTAURAR');
    await user.click(screen.getByRole('button', { name: 'Restaurar agora' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/mais novo/);
  });

  it('BKP-03 · backup sem contagem diz que o conteúdo não foi registrado', async () => {
    const user = userEvent.setup();
    montar({ section: 'dados-e-backup' });
    await user.click(screen.getByRole('button', { name: 'Escolher backup' }));
    await user.click(
      screen.getByRole('button', { name: 'Restaurar o backup de 2026-10-04' }),
    );
    expect(screen.getByText(/conteúdo não registrado/)).toBeTruthy();
  });

  it('sem backup ainda, a seção diz "Nenhum backup feito" (CFG-06)', async () => {
    montar({
      section: 'dados-e-backup',
      settings: {
        kind: 'ready',
        value: {
          ...settings,
          backup: { ...settings.backup, last_success_at: null, files: [] },
        },
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Escolher backup' }));
    expect(screen.getByText(/Nenhum backup feito\./)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Backups guardados' })).toBeNull();
  });

  it('exibição troca o tema e a densidade sem recarregar', async () => {
    montar({ section: 'exibicao' });

    await userEvent.click(screen.getByRole('radio', { name: 'Escuro' }));
    expect(
      screen.getByRole('radio', { name: 'Escuro' }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(globalThis.document.documentElement.dataset['theme']).toBe('dark');

    await userEvent.click(screen.getByRole('radio', { name: 'Compacta' }));
    expect(
      screen.getByRole('radio', { name: 'Compacta' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('o backup mostra o último, pede um novo e diz que foi pedido', async () => {
    api.runBackup.mockResolvedValue({ job_id: 'j', already_queued: false });
    const reload = vi.fn();
    montar({ reload, section: 'dados-e-backup' });

    expect(screen.getByText('Último backup')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Fazer backup agora' }));

    expect(api.runBackup).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Backup pedido\. Ele aparece/)).toBeTruthy();
    expect(reload).toHaveBeenCalled();
  });

  it('backup desligado na instalação não oferece um botão que promete o que não vai existir', () => {
    montar({
      section: 'dados-e-backup',
      settings: {
        kind: 'ready',
        value: { ...settings, backup: { ...settings.backup, enabled: false } },
      },
    });

    // O motivo vem na linha do "Último backup".
    expect(screen.getByText('Backup desligado nesta instalação')).toBeTruthy();
    const button = screen.getByRole('button', {
      name: 'Fazer backup agora',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('a falha do backup vem com a mensagem do erro', () => {
    montar({
      section: 'dados-e-backup',
      settings: {
        kind: 'ready',
        value: {
          ...settings,
          backup: {
            ...settings.backup,
            last_failure: {
              at: '2026-10-08T06:00:09Z',
              error: 'bucket recusou o upload',
            },
          },
        },
      },
    });

    expect(screen.getByText(/bucket recusou o upload/)).toBeTruthy();
  });

  it('importar, exportar e apagar estão de pé', () => {
    montar({ section: 'dados-e-backup' });

    for (const name of [
      'Importar arquivo',
      'CSV por tabela',
      'JSON completo',
      'Apagar dados',
    ]) {
      expect(
        (screen.getByRole('button', { name }) as HTMLButtonElement).disabled,
        name,
      ).toBe(false);
    }
  });

  it('apagar tudo só libera o botão com a frase inteira', async () => {
    const user = userEvent.setup();
    montar({ section: 'dados-e-backup' });

    await user.click(screen.getByRole('button', { name: 'Apagar dados' }));
    const confirm = screen.getByRole('button', { name: 'Apagar tudo' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    await user.type(screen.getByPlaceholderText('APAGAR'), 'APAGAR');
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });

  it('instalação vazia diz como começar, e erro de leitura não vira tela vazia', () => {
    const { unmount } = montar({
      settings: {
        kind: 'ready',
        value: {
          ...settings,
          portfolios: [],
          archived_portfolios: [],
        },
      },
    });
    expect(screen.getByText(/Nada cadastrado ainda/)).toBeTruthy();
    expect(screen.getByText(/Nenhuma carteira ainda/)).toBeTruthy();
    unmount();

    montar({ settings: { kind: 'error', error: new Error('api fora do ar') } });
    expect(screen.getByRole('alert').textContent).toMatch(/api fora do ar/);
    expect(screen.queryByRole('heading', { name: 'Carteiras' })).toBeNull();
  });

  it('CFG-07 · o menu tem versão em seletor e as setas percorrem os itens', async () => {
    const user = userEvent.setup();
    montar({ section: 'dados-e-backup' });

    const select = screen.getByRole('combobox', { name: 'Seção de configuração' });
    expect((select as HTMLSelectElement).value).toBe('dados-e-backup');

    const menu = screen.getByRole('navigation', { name: 'Seções de configuração' });
    const buttons = within(menu).getAllByRole('button');
    buttons[0]?.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(buttons[1]);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(buttons[0]);
  });

  it.each(['light', 'dark'])(
    'CFG-08 · sem violação AA nas subtelas (tema %s)',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      const sections: SectionId[] = [
        'exibicao',
        'contas-e-cartoes',
        'carteiras',
        'dados-de-mercado',
        'dados-e-backup',
      ];
      for (const section of sections) {
        const { container, unmount } = montar({ section });
        const found = await axe.run(container, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
          rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
        });
        expect(found.violations.map((v) => `${section}: ${v.id}`)).toEqual([]);
        unmount();
      }
    },
  );
});
