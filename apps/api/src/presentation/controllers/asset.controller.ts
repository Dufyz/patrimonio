import type {
  archiveAsset,
  deleteManualPrice,
  createAsset,
  createFixedIncomeAsset,
  deleteAsset,
  getAsset,
  getCaixinha,
  previewCaixinhaRedemption,
  redeemCaixinha,
  listAssets,
  listManualPrices,
  setManualPrice,
  transferCustody,
  listCustodyTransfers,
  deleteCustodyTransfer,
  updateAsset,
} from '@patrimonio/application';
import type {
  CaixinhaRedemptionBody,
  CreateAssetBody,
  SetManualPriceBody,
  TransferCustodyBody,
  UpdateAssetBody,
} from '@patrimonio/contracts';
import type { RequestHandler } from 'express';

import { idempotencyKey, sendFailure, validatedQuery } from '../middleware/respond.js';

export type AssetDeps = {
  readonly usecases: {
    readonly listAssets: ReturnType<typeof listAssets>;
    readonly getAsset: ReturnType<typeof getAsset>;
    readonly createAsset: ReturnType<typeof createAsset>;
    readonly createFixedIncomeAsset: ReturnType<typeof createFixedIncomeAsset>;
    readonly updateAsset: ReturnType<typeof updateAsset>;
    readonly archiveAsset: ReturnType<typeof archiveAsset>;
    readonly deleteAsset: ReturnType<typeof deleteAsset>;
    readonly setManualPrice: ReturnType<typeof setManualPrice>;
    readonly listManualPrices: ReturnType<typeof listManualPrices>;
    readonly deleteManualPrice: ReturnType<typeof deleteManualPrice>;
    readonly transferCustody: ReturnType<typeof transferCustody>;
    readonly listCustodyTransfers: ReturnType<typeof listCustodyTransfers>;
    readonly deleteCustodyTransfer: ReturnType<typeof deleteCustodyTransfer>;
    readonly getCaixinha: ReturnType<typeof getCaixinha>;
    readonly previewCaixinhaRedemption: ReturnType<typeof previewCaixinhaRedemption>;
    readonly redeemCaixinha: ReturnType<typeof redeemCaixinha>;
  };
};

export type AssetController = {
  readonly list: RequestHandler;
  readonly detail: RequestHandler;
  readonly create: RequestHandler;
  readonly update: RequestHandler;
  readonly archive: RequestHandler;
  readonly remove: RequestHandler;
  readonly setManualPrice: RequestHandler;
  readonly listManualPrices: RequestHandler;
  readonly deleteManualPrice: RequestHandler;
  readonly transferCustody: RequestHandler;
  readonly listCustodyTransfers: RequestHandler;
  readonly deleteCustodyTransfer: RequestHandler;
  readonly caixinha: RequestHandler;
  readonly previewCaixinhaRedemption: RequestHandler;
  readonly redeemCaixinha: RequestHandler;
};

type AssetQuery = {
  readonly search?: string;
  readonly origin?: 'market' | 'manual';
  readonly include_archived: boolean;
};

export const createAssetController = (deps: AssetDeps): AssetController => ({
  list: async (request, response) => {
    const query = validatedQuery<AssetQuery>(request);
    const result = await deps.usecases.listAssets({
      search: query?.search,
      origin: query?.origin,
      includeArchived: query?.include_archived === true,
    });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ assets: result.value });
  },

  detail: async (request, response) => {
    const result = await deps.usecases.getAsset(String(request.params['asset_id']));

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ asset: result.value });
  },

  /**
   * O ativo listado vem da base de mercado; o título bancário é cadastrado com
   * emissor, indexador e taxa, e aí o código interno e o nome exibido são
   * gerados — ninguém quer digitar "CDB Banco C 10/2028 · 112% CDI" a cada
   * aplicação.
   */
  create: async (request, response) => {
    const body = request.body as CreateAssetBody;

    const result =
      body.origin === 'manual'
        ? await deps.usecases.createFixedIncomeAsset({
            kind: body.kind,
            issuer_id: body.issuer_id,
            indexer: body.indexer,
            rate: body.rate,
            issued_at: body.issued_at,
            maturity_date: body.maturity_date,
            liquidity: body.liquidity,
            liquidity_days: body.liquidity_days,
            tax_regime: body.tax_regime,
            redemption_rule: body.redemption_rule,
            lot_term_months: body.lot_term_months,
            name: body.name,
            category_id: body.category_id,
          })
        : await deps.usecases.createAsset({
            ticker: body.ticker,
            name: body.name,
            origin: 'market',
            b3_type: body.b3_type,
            etf_exposure: body.etf_exposure,
            category_id: body.category_id,
            sector: body.sector,
            price_source: body.price_source,
            maturity_date: body.maturity_date,
            indexer: body.indexer,
            rate: body.rate,
          });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(201).json({ asset: result.value, message: 'Ativo cadastrado' });
  },

  update: async (request, response) => {
    const result = await deps.usecases.updateAsset(
      String(request.params['asset_id']),
      request.body as UpdateAssetBody,
      { origin_request_id: request.requestId },
    );

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ asset: result.value, message: 'Ativo atualizado' });
  },

  archive: async (request, response) => {
    const { archived } = request.body as { archived: boolean };
    const result = await deps.usecases.archiveAsset(
      String(request.params['asset_id']),
      archived,
    );

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({
      asset: result.value,
      message: archived ? 'Ativo arquivado' : 'Ativo reativado',
    });
  },

  remove: async (request, response) => {
    const result = await deps.usecases.deleteAsset(String(request.params['asset_id']));

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ result: result.value, message: 'Ativo excluído' });
  },

  /**
   * Preço manual: vale até a fonte automática voltar a responder para aquele
   * ativo, e aparece marcado como manual nas tabelas enquanto vale.
   */
  setManualPrice: async (request, response) => {
    const body = request.body as SetManualPriceBody;

    const result = await deps.usecases.setManualPrice({
      asset_id: String(request.params['asset_id']),
      price_date: body.price_date,
      price: body.price,
    });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({
      manual_price: result.value.manual_price,
      preview: result.value.preview,
      message: 'Preço manual salvo',
    });
  },

  listManualPrices: async (request, response) => {
    const result = await deps.usecases.listManualPrices(
      String(request.params['asset_id']),
    );

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ manual_prices: result.value });
  },

  deleteManualPrice: async (request, response) => {
    const result = await deps.usecases.deleteManualPrice(
      String(request.params['asset_id']),
      String(request.params['price_date']),
    );

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ message: 'Preço manual removido' });
  },

  /**
   * Transferir o ativo para outra instituição. A origem é a custódia atual, lida
   * do livro; a troca não vende nem compra, e por isso não enfileira recálculo.
   */
  transferCustody: async (request, response) => {
    const body = request.body as TransferCustodyBody;

    const result = await deps.usecases.transferCustody({
      portfolio_id: String(request.params['portfolio_id']),
      asset_id: String(request.params['asset_id']),
      to_institution_id: body.to_institution_id,
      transfer_date: body.transfer_date,
      note: body.note ?? null,
    });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(201).json({
      custody_transfer: result.value.transfer,
      from_institution_name: result.value.from_institution_name,
      to_institution_name: result.value.to_institution_name,
      message: 'Custódia transferida',
    });
  },

  listCustodyTransfers: async (request, response) => {
    const result = await deps.usecases.listCustodyTransfers(
      String(request.params['portfolio_id']),
      String(request.params['asset_id']),
    );

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ custody_transfers: result.value });
  },

  deleteCustodyTransfer: async (request, response) => {
    const result = await deps.usecases.deleteCustodyTransfer(
      String(request.params['portfolio_id']),
      String(request.params['asset_id']),
      String(request.params['transfer_id']),
    );

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    response.status(200).json({ message: 'Transferência desfeita' });
  },

  caixinha: async (request, response) => {
    const query = validatedQuery<{ readonly as_of?: string }>(request);

    const result = await deps.usecases.getCaixinha({
      portfolio_id: String(request.params['portfolio_id']),
      asset_id: String(request.params['asset_id']),
      ...(query?.as_of === undefined ? {} : { as_of: query.as_of }),
    });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    const {
      as_of,
      rule,
      valuation,
      incomplete,
      missing_days: missingDays,
    } = result.value;

    response.status(200).json({
      as_of,
      redemption_rule: rule,
      lots: valuation.lots,
      principal: valuation.principal,
      gross_value: valuation.gross_value,
      accrued_interest: valuation.accrued_interest,
      iof_due: valuation.iof_due,
      tax_due: valuation.tax_due,
      net_value: valuation.net_value,
      incomplete,
      missing_days: missingDays,
    });
  },

  previewCaixinhaRedemption: async (request, response) => {
    const body = request.body as CaixinhaRedemptionBody;

    const result = await deps.usecases.previewCaixinhaRedemption({
      portfolio_id: String(request.params['portfolio_id']),
      asset_id: String(request.params['asset_id']),
      trade_date: body.trade_date,
      amount: body.amount,
      net_amount: body.net_amount,
      tax_due: body.tax_due,
      iof_due: body.iof_due,
    });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    const { plan, rule, incomplete } = result.value;

    response.status(200).json({
      redemption_rule: rule,
      slices: plan.slices,
      gross_value: plan.gross_value,
      iof_due: plan.iof_due,
      tax_due: plan.tax_due,
      net_value: plan.net_value,
      estimated_tax_due: plan.estimated_tax_due,
      estimated_iof_due: plan.estimated_iof_due,
      informed_taxes: plan.informed_taxes,
      insufficient: plan.insufficient,
      available_gross: plan.available_gross,
      incomplete,
    });
  },

  redeemCaixinha: async (request, response) => {
    const body = request.body as CaixinhaRedemptionBody;
    const key = idempotencyKey(request);

    const result = await deps.usecases.redeemCaixinha({
      portfolio_id: String(request.params['portfolio_id']),
      asset_id: String(request.params['asset_id']),
      trade_date: body.trade_date,
      amount: body.amount,
      net_amount: body.net_amount,
      tax_due: body.tax_due,
      iof_due: body.iof_due,
      ...(key === undefined ? {} : { idempotency_key: key }),
    });

    if (result.isFailure()) {
      sendFailure(request, response, result.value);
      return;
    }

    const { transaction, redemption, queued, replayed } = result.value;

    response.status(replayed ? 200 : 201).json({
      transaction,
      redemption:
        redemption === null
          ? null
          : {
              redemption_rule: redemption.rule,
              slices: redemption.plan.slices,
              gross_value: redemption.plan.gross_value,
              iof_due: redemption.plan.iof_due,
              tax_due: redemption.plan.tax_due,
              net_value: redemption.plan.net_value,
              estimated_tax_due: redemption.plan.estimated_tax_due,
              estimated_iof_due: redemption.plan.estimated_iof_due,
              informed_taxes: redemption.plan.informed_taxes,
              insufficient: false,
              available_gross: redemption.plan.available_gross,
              incomplete: redemption.incomplete,
            },
      recalculation:
        queued === null
          ? null
          : {
              job_id: queued.id,
              dedupe_key: queued.dedupe_key,
              already_queued: queued.already_queued,
            },
      message: replayed ? 'Resgate já havia sido registrado' : 'Resgate registrado',
    });
  },
});
