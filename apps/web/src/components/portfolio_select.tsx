import { useInRouterContext, useNavigate } from 'react-router';

import { ALL_SCOPE } from '../lib/scope.js';
import { usePortfolios } from './portfolios_provider.js';
import { SearchSelect } from './search_select.js';

/**
 * INV-01 · O seletor de carteira das telas de Investimentos. Escreve a carteira
 * no caminho (`/carteiras/<escopo>/<tela>`), na mesma tela, e é o mesmo escopo
 * que a barra lateral lista.
 */
const Select = ({
  portfolioId,
  pathFor,
}: {
  /** A carteira escolhida; `null` é Todas. */
  readonly portfolioId: string | null;
  /** O caminho da tela atual no escopo `target`. */
  readonly pathFor: (target: string) => string;
}): React.ReactElement => {
  const navigate = useNavigate();
  const { portfolios, slugs, total, values } = usePortfolios();
  const scope = portfolioId === null ? ALL_SCOPE : (slugs.get(portfolioId) ?? ALL_SCOPE);

  return (
    <SearchSelect
      label="Carteira"
      toolbar={{ icon: 'list' }}
      value={scope}
      options={[
        { id: ALL_SCOPE, label: 'Todas as carteiras', value: total },
        ...portfolios.map((item) => ({
          id: slugs.get(item.id) ?? item.id,
          label: item.name,
          value: values[item.id] ?? null,
        })),
      ]}
      onChange={(next) => {
        void navigate(pathFor(next));
      }}
    />
  );
};

/** Fora de um roteador (galeria, testes de painel) o seletor não tem para onde navegar. */
export const PortfolioSelect = (
  props: React.ComponentProps<typeof Select>,
): React.ReactElement | null => (useInRouterContext() ? <Select {...props} /> : null);
