import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Compact } from './number.js';
import { ConfirmDialog, InfoTip, Menu } from './overlay.js';
import { PreferencesProvider } from './preferences.js';
import { SearchSelect } from './search_select.js';
import { AppShell } from './shell.js';
import { ShortcutProvider, useShortcuts } from './shortcuts.js';

const portfolios = [
  { id: 'longo', label: 'Longo prazo', value: '318904.12' },
  { id: 'imovel', label: 'Entrada do imóvel', value: '84800' },
  { id: 'reserva', label: 'Reserva', value: '62400' },
];

const screens = [
  { id: 'posicoes', label: 'Posições', icon: 'list', path: '/carteiras/longo/posicoes' },
  {
    id: 'estrategia',
    label: 'Estratégia',
    icon: 'target',
    path: '/carteiras/longo/estrategia',
  },
  {
    id: 'objetivos',
    label: 'Objetivo',
    icon: 'flag',
    path: '/carteiras/longo/objetivos',
  },
  {
    id: 'projecao',
    label: 'Projeção',
    icon: 'growth',
    path: '/carteiras/longo/projecao',
  },
] as const;

const groups = [
  {
    id: 'principal',
    title: null,
    entries: [
      { id: 'visao-geral', label: 'Visão geral', icon: 'grid', path: '/' },
      { id: 'lancamentos', label: 'Movimentações', icon: 'swap', path: '/lancamentos' },
    ],
  },
  {
    id: 'contas-e-cartoes',
    title: 'Contas e cartões',
    entries: [
      { id: 'contas', label: 'Contas', icon: 'bank', path: '/contas' },
      { id: 'cartoes', label: 'Cartões', icon: 'card', path: '/cartoes' },
    ],
  },
  {
    id: 'carteiras',
    title: 'Carteiras',
    portfolios: [
      { id: 'todas', label: 'Todas as carteiras', value: '466104.12' },
      ...portfolios,
    ].map((portfolio) => ({
      ...portfolio,
      path: `/carteiras/${portfolio.id}/posicoes`,
    })),
    entries: screens,
  },
  {
    id: 'planejamento',
    title: 'Planejamento',
    entries: [
      { id: 'recorrentes', label: 'Recorrentes', icon: 'repeat', path: '/recorrentes' },
    ],
  },
  {
    id: 'cadastros',
    title: 'Cadastros',
    entries: [
      { id: 'categorias', label: 'Categorias', icon: 'tag', path: '/categorias' },
    ],
  },
] as const;

const wrap = (node: React.ReactNode) =>
  render(
    <PreferencesProvider storage={null}>
      <ShortcutProvider>{node}</ShortcutProvider>
    </PreferencesProvider>,
  );

const shell = (props: Partial<React.ComponentProps<typeof AppShell>> = {}) => {
  const onGo = props.onGo ?? vi.fn();
  wrap(
    <AppShell
      groups={groups}
      activeId="posicoes"
      activePortfolio="longo"
      title="Longo prazo"
      settingsPath="/configuracoes"
      onGo={onGo}
      onOpenSearch={vi.fn()}
      width={1440}
      {...props}
    >
      <p>conteúdo da tela</p>
    </AppShell>,
  );
  return onGo;
};

const nav = (): HTMLElement => screen.getByRole('navigation');

describe('casca única', () => {
  it('mostra o rótulo de demonstração enquanto houver dado de demonstração', () => {
    shell({ demo: true });

    expect(within(nav()).getByText('Demonstração')).toBeVisible();
  });

  it('sem dado de demonstração, o rótulo não aparece', () => {
    shell();

    expect(screen.queryByText('Demonstração')).toBeNull();
  });

  it('o topo mostra só o nome, sem seletor de área', () => {
    shell();

    expect(within(nav()).getByText('Patrimônio')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Trocar de área/u })).toBeNull();
  });

  it('o primeiro Tab leva ao link de pular para o conteúdo', async () => {
    const user = userEvent.setup();
    shell();

    await user.tab();

    const skip = screen.getByRole('link', { name: 'Pular para o conteúdo' });
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute('href', '#conteudo');
    expect(document.getElementById('conteudo')).toBeInTheDocument();
  });

  it('os grupos aparecem na ordem da especificação, sem seletor de áreas', () => {
    shell();

    const titles = within(nav())
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(titles).toEqual([
      'Contas e cartões',
      'Carteiras',
      'Planejamento',
      'Cadastros',
    ]);
    // Visão geral e Movimentações abrem a barra, soltos, antes de qualquer grupo.
    const labels = within(nav())
      .getAllByRole('button')
      .map((button) => button.getAttribute('title') ?? button.textContent);
    expect(labels.indexOf('Visão geral')).toBeLessThan(labels.indexOf('Movimentações'));
    expect(labels.indexOf('Movimentações')).toBeLessThan(labels.indexOf('Contas'));
    expect(labels.at(-1)).toBe('Configurações');
  });

  it('a barra lateral mostra o valor de cada carteira', () => {
    shell();
    expect(within(nav()).getByText('318,9k')).toBeVisible();
    expect(within(nav()).getByText('84,8k')).toBeVisible();
  });

  it('o botão de recolher leva a barra ao trilho e a lembra', async () => {
    const user = userEvent.setup();
    shell();

    await user.click(screen.getByRole('button', { name: 'Recolher barra lateral' }));

    expect(nav()).toHaveClass('w-[64px]');
    expect(screen.getByRole('button', { name: 'Expandir barra lateral' })).toBeVisible();
    expect(globalThis.localStorage.getItem('patrimonio:sidebar-collapsed')).toBe('1');
    globalThis.localStorage.removeItem('patrimonio:sidebar-collapsed');
  });

  it('o trilho mostra os ícones e as siglas das carteiras, TD para Todas', async () => {
    shell({ width: 1100 });

    const rail = nav();
    expect(within(rail).getByTitle('Contas')).toBeVisible();
    expect(within(rail).getByTitle('Entrada do imóvel')).toHaveTextContent('EN');
    expect(within(rail).getByTitle('Todas as carteiras')).toHaveTextContent('TD');
    expect(within(rail).getByTitle('Configurações')).toBeVisible();
  });

  it('clicar numa carteira vai ao caminho que a camada de rotas decidiu', async () => {
    const user = userEvent.setup();
    const onGo = shell();

    await user.click(screen.getByRole('button', { name: /Entrada do imóvel/u }));

    expect(onGo).toHaveBeenCalledWith('/carteiras/imovel/posicoes');
  });

  it('clicar numa tela de fluxo e na Visão geral navega para elas', async () => {
    const user = userEvent.setup();
    const onGo = shell();

    await user.click(screen.getByRole('button', { name: 'Contas' }));
    expect(onGo).toHaveBeenLastCalledWith('/contas');

    await user.click(within(nav()).getAllByRole('button', { name: /Visão geral/u })[0]!);
    expect(onGo).toHaveBeenLastCalledWith('/');
  });

  it('Configurações fica no pé e abre a tela global', async () => {
    const user = userEvent.setup();
    const onGo = shell();

    await user.click(screen.getByRole('button', { name: 'Configurações' }));

    expect(onGo).toHaveBeenCalledWith('/configuracoes');
  });

  it('só a tela de agora fica destacada', () => {
    shell();

    const current = within(nav())
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-current'));
    // A carteira da URL e a tela de carteira; nada mais.
    expect(current.map((button) => button.getAttribute('title'))).toEqual([
      'Longo prazo',
      'Posições',
    ]);
  });

  it('numa tela de fluxo nenhuma carteira fica destacada', () => {
    shell({ activeId: 'contas', activePortfolio: null });

    const current = within(nav())
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-current'));
    expect(current.map((button) => button.getAttribute('title'))).toEqual(['Contas']);
  });

  it('em Configurações só ela fica destacada', () => {
    shell({ activeId: 'configuracoes', activePortfolio: null });

    const current = within(nav())
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-current'));
    expect(current.map((button) => button.getAttribute('title'))).toEqual([
      'Configurações',
    ]);
  });

  it('em tela média a barra lateral colapsa para ícones', () => {
    shell({ width: 1100 });
    expect(screen.queryByText('Buscar')).not.toBeInTheDocument();
    expect(nav()).toHaveClass('w-[64px]');
  });

  it('em tela estreita a barra lateral vira gaveta, com o título da tela', async () => {
    const user = userEvent.setup();
    shell({ width: 820 });

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Abrir a barra lateral' }));

    expect(screen.getByRole('button', { name: /Posições/u })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

describe('gaveta e janela estreita (NAV-05)', () => {
  it('a gaveta leva o foco para dentro, fecha com Esc e devolve o foco ao botão', async () => {
    const user = userEvent.setup();
    shell({ width: 820 });

    const opener = screen.getByRole('button', { name: 'Abrir a barra lateral' });
    await user.click(opener);
    expect(screen.getByRole('navigation')).toContainElement(
      document.activeElement as HTMLElement,
    );

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('o Tab não escapa da gaveta', async () => {
    const user = userEvent.setup();
    shell({ width: 820 });
    await user.click(screen.getByRole('button', { name: 'Abrir a barra lateral' }));

    for (let index = 0; index < 40; index += 1) await user.tab();

    expect(screen.getByRole('navigation')).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it('abaixo de 640 px o app é só consulta; acima, não', () => {
    shell({ width: 600 });
    expect(document.querySelector('[data-consulta]')).toHaveAttribute(
      'data-consulta',
      'true',
    );
  });

  it('em janela larga a movimentação fica disponível', () => {
    shell({ width: 1440 });
    expect(document.querySelector('[data-consulta]')).toHaveAttribute(
      'data-consulta',
      'false',
    );
  });
});

describe('sobreposições', () => {
  const items = [
    { id: 'lancar', label: 'Lançar compra ou venda', shortcut: 'L', onSelect: vi.fn() },
    { id: 'abrir', label: 'Abrir ativo', onSelect: vi.fn() },
    { id: 'excluir', label: 'Excluir', destructive: true, onSelect: vi.fn() },
  ];

  it('o menu nasce fechado', () => {
    wrap(<Menu label="Ações da posição" items={items} />);
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
  });

  it('o menu abre, fecha com Esc e devolve o foco a quem o abriu', async () => {
    const user = userEvent.setup();
    wrap(<Menu label="Ações da posição" items={items} />);

    const trigger = screen.getByRole('button', { name: 'Ações da posição' });
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeVisible();

    const entries = screen.getAllByRole('menuitem');
    expect(entries.at(-1)).toHaveTextContent('Excluir');
    expect(entries.at(-1)).toHaveClass('text-negative');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('o menu fecha com clique fora', async () => {
    const user = userEvent.setup();
    wrap(
      <div>
        <Menu label="Ações da posição" items={items} />
        <p>fora do menu</p>
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Ações da posição' }));
    await user.click(screen.getByText('fora do menu'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('a confirmação nomeia exatamente o que será excluído', () => {
    wrap(
      <ConfirmDialog
        open
        title="Excluir carteira"
        subject="a carteira Longo prazo, com 28 posições e 412 movimentações"
        consequence="As movimentações são apagados junto; não dá para desfazer."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(
      screen.getByText('a carteira Longo prazo, com 28 posições e 412 movimentações'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Excluir' })).toHaveClass('bg-negative');
  });

  it('a dica de informação abre pelo teclado', async () => {
    const user = userEvent.setup();
    wrap(<InfoTip label="O que é cota">A cota isola o efeito dos aportes.</InfoTip>);

    await user.tab();
    expect(screen.getByRole('tooltip')).toHaveTextContent('A cota isola');
  });

  it('o seletor com poucas opções não mostra campo de busca', async () => {
    const user = userEvent.setup();
    wrap(
      <SearchSelect
        label="Carteira"
        value="longo"
        onChange={vi.fn()}
        options={portfolios.map((portfolio) => ({
          id: portfolio.id,
          label: portfolio.label,
          value: portfolio.value,
        }))}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Carteira' }));
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('a partir de seis opções o seletor busca por digitação', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    wrap(
      <SearchSelect
        label="Ativo"
        value={null}
        onChange={onChange}
        options={[
          { id: 'ITUB4', label: 'ITUB4', hint: 'Itaú Unibanco PN' },
          { id: 'ITUB3', label: 'ITUB3', hint: 'Itaú Unibanco ON' },
          { id: 'WEGE3', label: 'WEGE3', hint: 'WEG ON' },
          { id: 'VALE3', label: 'VALE3', hint: 'Vale ON' },
          { id: 'PETR4', label: 'PETR4', hint: 'Petrobras PN' },
          { id: 'EGIE3', label: 'EGIE3', hint: 'Engie ON' },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Ativo' }));
    await user.type(screen.getByRole('searchbox'), 'itu');

    expect(screen.getAllByRole('option')).toHaveLength(2);

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('ITUB3');
  });
});

const Screen = ({ onEdit }: { readonly onEdit: () => void }): React.ReactElement => {
  const [value, setValue] = useState('');
  const handlers = useMemo(() => ({ row_edit: onEdit }), [onEdit]);
  useShortcuts(handlers);

  return (
    <label>
      Observação
      <input value={value} onChange={(event) => setValue(event.target.value)} />
    </label>
  );
};

describe('atalhos de teclado', () => {
  it('a tela registra o que o atalho faz', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    wrap(<Screen onEdit={onEdit} />);

    await user.keyboard('e');
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it('nenhum atalho dispara com o foco em campo de texto', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    wrap(<Screen onEdit={onEdit} />);

    await user.click(screen.getByLabelText('Observação'));
    await user.type(screen.getByLabelText('Observação'), 'entrada e saída');

    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Observação')).toHaveValue('entrada e saída');
  });

  it('a ajuda lista todos os atalhos ativos', async () => {
    const user = userEvent.setup();
    wrap(<Screen onEdit={vi.fn()} />);

    await user.keyboard('?');

    const dialog = screen.getByRole('dialog', { name: 'Atalhos de teclado' });
    expect(within(dialog).getByText('Posições')).toBeVisible();
    expect(within(dialog).getByText('G P')).toBeVisible();
    expect(within(dialog).getByText('⌘K')).toBeVisible();
  });

  it('`H` esconde os valores de qualquer lugar', async () => {
    const user = userEvent.setup();
    wrap(
      <div>
        <Screen onEdit={vi.fn()} />
        <Compact value="318904.12" />
      </div>,
    );

    expect(screen.getByText('318,9k')).toBeVisible();
    await user.keyboard('h');
    expect(screen.queryByText('318,9k')).not.toBeInTheDocument();
  });
});
