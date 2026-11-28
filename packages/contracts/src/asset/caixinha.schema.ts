import { REDEMPTION_RULES } from '@patrimonio/domain';
import { z } from 'zod';

import {
  dateOnly,
  decimalString,
  nonNegativeDecimal,
  uuid,
} from '../support/primitives.schema.js';

const scope = z.object({ portfolio_id: uuid, asset_id: uuid });

export const redemptionRuleResourceSchema = z.enum(REDEMPTION_RULES);

export const caixinhaLotSchema = z.object({
  id: uuid,
  /** Data da aplicação: é dela que contam o rendimento e a alíquota do IR. */
  trade_date: dateOnly,
  /** Nulo é lote sem vencimento. */
  maturity_date: dateOnly.nullable(),
  /** Já venceu na data, ou não tem vencimento. */
  settlement_date: z.string(),
  settled: z.boolean(),
  matured: z.boolean(),
  /** Dá para resgatar na data: venceu, ou a caixinha tem liquidez diária. */
  redeemable: z.boolean(),
  principal: decimalString,
  remaining: decimalString,
  gross_value: decimalString,
  accrued_interest: decimalString,
  elapsed_days: z.number().int(),
  iof_rate: decimalString,
  iof_due: decimalString,
  tax_rate: decimalString,
  tax_due: decimalString,
  net_value: decimalString,
});

/** Os lotes da caixinha numa data: cada aplicação com valor e IR do próprio prazo. */
export const getCaixinhaSchema = z.object({
  params: scope,
  query: z.object({ as_of: dateOnly.optional() }),
});

export const caixinhaResponseSchema = z.object({
  as_of: dateOnly,
  redemption_rule: redemptionRuleResourceSchema,
  lots: z.array(caixinhaLotSchema),
  principal: decimalString,
  gross_value: decimalString,
  /** Soma do rendimento dos lotes abertos. */
  accrued_interest: decimalString,
  iof_due: decimalString,
  tax_due: decimalString,
  net_value: decimalString,
  /** Algum dia útil sem índice publicado: o valor é o melhor disponível. */
  incomplete: z.boolean(),
  /** Os dias úteis sem índice, em ordem; vazio quando a série está completa. */
  missing_days: z.array(dateOnly),
});

/**
 * O resgate pelo bruto (`amount`, o que a caixinha debita) ou pelo líquido
 * (`net_amount`, o que cai na conta — o "valor solicitado" do banco). Com o
 * comprovante, `tax_due` e `iof_due` (os dois) valem no lugar da estimativa.
 */
const redemptionBody = z
  .object({
    trade_date: dateOnly,
    amount: nonNegativeDecimal.optional(),
    net_amount: nonNegativeDecimal.optional(),
    tax_due: nonNegativeDecimal.optional(),
    iof_due: nonNegativeDecimal.optional(),
  })
  .refine((body) => (body.amount === undefined) !== (body.net_amount === undefined), {
    message: 'Informe o valor bruto ou o líquido, um dos dois.',
    path: ['amount'],
  })
  .refine((body) => (body.tax_due === undefined) === (body.iof_due === undefined), {
    message: 'Informe IR e IOF juntos, como no comprovante.',
    path: ['tax_due'],
  });

export const previewCaixinhaRedemptionSchema = z.object({
  params: scope,
  body: redemptionBody,
});

export const redeemCaixinhaSchema = z.object({
  params: scope,
  body: redemptionBody,
});

export const caixinhaSliceSchema = z.object({
  lot_id: uuid,
  trade_date: dateOnly,
  principal: decimalString,
  gross_value: decimalString,
  iof_due: decimalString,
  tax_rate: decimalString,
  tax_due: decimalString,
  net_value: decimalString,
  closes_lot: z.boolean(),
});

export const caixinhaRedemptionPlanSchema = z.object({
  redemption_rule: redemptionRuleResourceSchema,
  slices: z.array(caixinhaSliceSchema),
  gross_value: decimalString,
  iof_due: decimalString,
  tax_due: decimalString,
  net_value: decimalString,
  /** O IR e o IOF que o app estima: a sugestão quando os do comprovante são outros. */
  estimated_tax_due: decimalString.optional(),
  estimated_iof_due: decimalString.optional(),
  /** IR e IOF vieram do comprovante. */
  informed_taxes: z.boolean().optional(),
  insufficient: z.boolean(),
  available_gross: decimalString,
  incomplete: z.boolean(),
});

export type GetCaixinhaResponse = z.infer<typeof caixinhaResponseSchema>;
export type CaixinhaRedemptionPlan = z.infer<typeof caixinhaRedemptionPlanSchema>;
export type CaixinhaRedemptionBody = z.infer<typeof redeemCaixinhaSchema>['body'];
