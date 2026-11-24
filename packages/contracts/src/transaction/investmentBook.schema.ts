import { z } from 'zod';

import { dateOnly, uuid } from '../support/primitives.schema.js';

/** Lista por vírgula ou repetida na query: `?tipo=APORTE,RESGATE` ou `?tipo=A&tipo=B`. */
const csvList = <T extends z.ZodTypeAny>(item: T) =>
  z
    .preprocess((value) => {
      if (typeof value === 'string')
        return value.split(',').filter((part) => part !== '');
      if (Array.isArray(value)) {
        return value.flatMap((part) =>
          typeof part === 'string' ? part.split(',').filter((p) => p !== '') : [part],
        );
      }
      return value;
    }, z.array(item))
    .optional();

export const INVESTMENT_KIND_VALUES = [
  'APORTE',
  'RESGATE',
  'PROVENTO',
  'EVENTO',
] as const;

/** O livro de Investimentos: filtros, agrupamento e cursor. Não tem previstos. */
export const listInvestmentBookSchema = z.object({
  query: z.object({
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    tipo: csvList(z.enum(INVESTMENT_KIND_VALUES)),
    carteira: csvList(uuid),
    ativo: csvList(uuid),
    classe: csvList(z.string().min(1).max(60)),
    q: z.string().trim().max(120).optional(),
    groupBy: z.enum(['dia', 'tipo', 'ativo', 'carteira']).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
});
