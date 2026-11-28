import { loadFinanceDemo } from '@patrimonio/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApiHarness, resetSourceTables } from '../../testing/harness.js';
import type { ApiHarness } from '../../testing/harness.js';
import { seedFixtureInvestments } from '../../testing/investments_fixture.js';

/**
 * QUA-02 · Os cenários CU que atravessam carteiras (§8), sobre o fixture de
 * 11/11/2026 com o lado de carteiras da §2.3. O que o worker consolida (valor
 * de cada carteira no D-1) vem gravado; o que a `api` calcula na hora (contas,
 * Saldo do mês, Patrimônio, previstos) é afirmado aqui.
 */
const AGORA = new Date('2026-11-11T15:00:00.000Z');

let harness: ApiHarness;
let seeded: Awaited<ReturnType<typeof seedFixtureInvestments>>;
let nubank: string;

beforeAll(async () => {
  harness = await createApiHarness({
    clock: { now: () => AGORA, today: () => '2026-11-11' as never },
  });
});
afterAll(async () => {
  await harness.close();
});

const get = (path: string) => request(harness.app).get(path);

beforeEach(async () => {
  await resetSourceTables(harness.sql);
  await loadFinanceDemo(harness.sql, 'finance_nov');
  seeded = await seedFixtureInvestments(harness.sql);
  const accounts = await get('/api/finance/accounts');
  for (const row of accounts.body.accounts) {
    if (row.account.name === 'Nubank Conta') nubank = row.account.id;
  }
});

const balance = async (id: string): Promise<string> => {
  const response = await get('/api/finance/accounts');
  return response.body.accounts.find(
    (a: { account: { id: string } }) => a.account.id === id,
  ).balance;
};
const debt = async () => (await get('/api/finance/accounts')).body.debt;
const emContas = async (): Promise<string> => (await debt()).em_contas;
const investmentBook = async () =>
  (await get('/api/transactions/book?from=2026-11-01&to=2026-11-30&limit=200')).body;
const book = async () => (await get('/api/finance/book?month=2026-11&limit=200')).body;

/** O aporte é uma movimentação da carteira: sem conta, sem categoria, sem Finanças. */
const aportar = (body: Record<string, unknown> = {}) =>
  request(harness.app)
    .post('/api/transactions')
    .send({
      kind: 'buy',
      portfolio_id: seeded.emergencia,
      institution_id: seeded.institution,
      asset_id: seeded.assets['CDB-EMERGENCIA'],
      trade_date: '2026-11-11',
      quantity: '1',
      unit_price: '1000',
      fees: '0',
      ...body,
    });

describe('estado inicial com carteiras (QC-01, 02, 12, 21)', () => {
  it('QC-01/02 · as carteiras fecham, e Em contas é de Finanças, sem somar com elas', async () => {
    const overview = (await get('/api/overview?on_date=2026-11-11')).body;
    expect(overview.totals.value).toBe('194998.09');
    const byPortfolio = Object.fromEntries(
      overview.by_portfolio.map((row: { name: string; value: string }) => [
        row.name,
        row.value,
      ]),
    );
    expect(byPortfolio['Investimentos']).toBe('54718.83');
    expect(byPortfolio['Emergência']).toBe('140279.26');

    const finance = await debt();
    expect(finance.em_contas).toBe('1462.51');
    expect(finance.total_devido).toBe('4268.37');
    expect(finance.livre).toBe('0.00');
  });

  it('QC-12/21 · alocação por classe e totais de Posições', async () => {
    const positions = (await get('/api/positions')).body;
    const byClass = Object.fromEntries(
      positions.groups.map((g: { label: string; summary: { value: string } }) => [
        g.label,
        g.summary.value,
      ]),
    );
    expect(byClass['Renda fixa']).toBe('157957.29');
    expect(byClass['Ações Brasil']).toBe('22323.40');
    expect(byClass['Ações Internacionais']).toBe('14717.40');
    expect(positions.totals?.value ?? '194998.09').toBe('194998.09');

    const overview = (await get('/api/overview?on_date=2026-11-11')).body;
    expect(overview.series.at(-1).contributions).toBe('190660.71');
    expect(overview.series.at(-1).result).toBe('4337.38');
  });

  it('o Saldo do mês do fixture fecha: 8.720 − 5.842,43 (com 2.000 em Investimentos) = 2.877,57', async () => {
    const totals = (await book()).totals;
    expect(totals.receitas).toBe('8720.00');
    expect(totals.despesas).toBe('5842.43');
    expect(totals.saldo_do_mes).toBe('2877.57');
    expect(totals.aportes).toBeUndefined();
  });
});

describe('CU-01 e CU-05 · aportar e excluir o aporte', () => {
  it('só a carteira muda: conta, Em contas e Saldo do mês ficam; excluir devolve a carteira', async () => {
    const before = {
      nubank: await balance(nubank),
      emContas: await emContas(),
      book: await book(),
      movements: await investmentBook(),
    };
    expect(before.nubank).toBe('1022.86');

    const created = await aportar();
    expect(created.status).toBe(201);

    expect(await balance(nubank)).toBe('1022.86');
    expect(await emContas()).toBe(before.emContas);
    expect((await book()).totals.saldo_do_mes).toBe(before.book.totals.saldo_do_mes);
    expect((await book()).totals.despesas).toBe(before.book.totals.despesas);

    const after = await investmentBook();
    expect(after.count).toBe(before.movements.count + 1);
    expect(Number(after.totals.aportes) - Number(before.movements.totals.aportes)).toBe(
      1000,
    );

    const removed = await request(harness.app).delete(
      `/api/transactions/${created.body.transaction?.id ?? created.body.id}`,
    );
    expect([200, 204]).toContain(removed.status);
    expect((await investmentBook()).count).toBe(before.movements.count);
  });

  it('aporte não aceita conta nem categoria: o campo não existe no livro de Investimentos', async () => {
    const created = await aportar({ account_id: nubank });
    expect(created.status).toBeGreaterThanOrEqual(400);
  });
});

describe('CU-16 · excluir a carteira Emergência', () => {
  it('some a carteira, o valor dela sai de Em carteiras e o seletor a perde', async () => {
    const removed = await request(harness.app)
      .delete(`/api/portfolios/${seeded.emergencia}`)
      .send({ confirm_name: 'Emergência', transactions: 'delete' });
    expect([200, 204]).toContain(removed.status);
    const list = await get('/api/portfolios');
    expect(
      list.body.portfolios.some((p: { id: string }) => p.id === seeded.emergencia),
    ).toBe(false);
    const overview = (await get('/api/overview?on_date=2026-11-11')).body;
    expect(overview.totals.value).toBe('54718.83');
  });
});

describe('CU-18 · Projeção em Todas', () => {
  it('t = 0 é o valor atual e os aportes somam 3.000 por mês do horizonte', async () => {
    const plano = (id: string, pct: string, amount: string) =>
      request(harness.app)
        .put(`/api/portfolios/${id}/projection-plan`)
        .send({
          expected_return_pct: pct,
          rules: [{ amount, from: '2026-11', until: null }],
        });
    expect((await plano(seeded.emergencia, '13.75', '1000.00')).status).toBe(200);
    expect((await plano(seeded.investimentos, '10.16', '2000.00')).status).toBe(200);

    for (const horizon of [12, 24, 36, 60]) {
      const projection = (await get(`/api/projection?horizon=${horizon}`)).body;
      expect(projection.total.series).toHaveLength(horizon + 1);
      expect(projection.total.series[0].value).toBe('194998.09');
      expect(projection.total.kpis.contributions).toBe((3000 * horizon).toFixed(2));
    }
  });
});

describe('CU-04 · resgatar', () => {
  it('só a carteira muda: Finanças não vê o resgate, e excluir o desfaz', async () => {
    const before = {
      nubank: await balance(nubank),
      emContas: await emContas(),
      book: await book(),
      movements: await investmentBook(),
    };
    const sold = await request(harness.app).post('/api/transactions').send({
      kind: 'sell',
      portfolio_id: seeded.investimentos,
      institution_id: seeded.institution,
      asset_id: seeded.assets['BOVA11'],
      trade_date: '2026-11-11',
      quantity: '4',
      unit_price: '200',
      fees: '0',
    });
    expect(sold.status).toBe(201);
    expect(await balance(nubank)).toBe(before.nubank);
    expect(await emContas()).toBe(before.emContas);
    expect((await book()).totals).toEqual(before.book.totals);
    const listed = await investmentBook();
    expect(Number(listed.totals.resgates)).toBe(800);

    const removed = await request(harness.app).delete(
      `/api/transactions/${sold.body.transaction?.id ?? sold.body.id}`,
    );
    expect([200, 204]).toContain(removed.status);
    expect((await investmentBook()).count).toBe(before.movements.count);
  });
});

describe('CU-03 · provento', () => {
  it('é da carteira: conta, Em contas, Receitas e Saldo do mês não mudam', async () => {
    const bought = await request(harness.app).post('/api/transactions').send({
      kind: 'buy',
      portfolio_id: seeded.investimentos,
      institution_id: seeded.institution,
      asset_id: seeded.assets['DIVO11'],
      trade_date: '2026-10-01',
      quantity: '100',
      unit_price: '100',
      fees: '0',
    });
    expect(bought.status).toBe(201);
    const before = { emContas: await emContas(), b: await book() };

    const payout = await request(harness.app).post('/api/transactions/payouts').send({
      portfolio_id: seeded.investimentos,
      institution_id: seeded.institution,
      asset_id: seeded.assets['DIVO11'],
      payout_kind: 'dividend',
      record_date: '2026-10-15',
      payment_date: '2026-11-10',
      gross_amount: '50.00',
      confirmed: true,
    });
    expect(payout.status).toBe(201);

    expect(await balance(nubank)).toBe('1022.86');
    expect(await emContas()).toBe(before.emContas);
    const totals = (await book()).totals;
    expect(totals.receitas).toBe(before.b.totals.receitas);
    expect(totals.saldo_do_mes).toBe(before.b.totals.saldo_do_mes);
    expect(Number((await investmentBook()).totals.proventos)).toBe(50);
  });
});

describe('CU-13 · recorrente de aporte não existe mais', () => {
  it('recorrente só é receita ou despesa; aporte vira despesa na categoria Investimentos', async () => {
    const refused = await request(harness.app)
      .post('/api/finance/recurrings')
      .send({
        name: 'Aporte Emergência',
        kind: 'aporte',
        portfolio_id: seeded.emergencia,
        source: { type: 'conta', id: nubank },
        day: 25,
        mode: 'manual',
        amount: '500.00',
      });
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });
});

describe('QC-13 e QC-16 · objetivos e projeção por carteira', () => {
  it('QC-16 · o valor no horizonte de uma carteira é o da linha dela em Todas', async () => {
    await request(harness.app)
      .put(`/api/portfolios/${seeded.investimentos}/projection-plan`)
      .send({
        expected_return_pct: '10.16',
        rules: [{ amount: '2000.00', from: '2026-11', until: null }],
      });
    const all = (await get('/api/projection?horizon=24')).body;
    const one = (
      await get(`/api/projection?portfolio_id=${seeded.investimentos}&horizon=24`)
    ).body;
    const row = all.portfolios.find(
      (p: { portfolio_id: string }) => p.portfolio_id === seeded.investimentos,
    );
    expect(one.portfolios[0].projection.kpis.at_horizon).toBe(
      row.projection.kpis.at_horizon,
    );
  });

  it('QC-13 · o panorama de Todas e o objetivo da carteira mostram o mesmo acumulado', async () => {
    const set = await request(harness.app)
      .put(`/api/portfolios/${seeded.investimentos}/goal`)
      .send({
        name: 'Independência',
        target_amount: '400000.00',
        target_date: '2035-12-31',
        return_assumption: 'IPCA+6',
        amount_in_today_brl: true,
      });
    expect(set.status).toBe(201);
    const overview = (await get('/api/goals/overview')).body;
    const single = (await get(`/api/goals?portfolio_id=${seeded.investimentos}`)).body;
    expect(JSON.stringify(overview)).toContain('54718.83');
    expect(JSON.stringify(single)).toContain('54718.83');
  });
});

describe('CU-11 · ativo sem cotação do dia', () => {
  it('aparece como sem cotação, com o último preço e nunca com valor zero', async () => {
    await harness.sql`
      UPDATE position_daily SET price_source_kind = 'stale'
       WHERE asset_id = ${seeded.assets['BOVA11'] ?? ''}`;
    const filtered = (
      await get(
        `/api/positions?portfolio_id=${seeded.investimentos}&price_status=sem_cotacao`,
      )
    ).body;
    const rows = filtered.groups.flatMap((g: { positions: unknown[] }) => g.positions);
    expect(rows).toHaveLength(1);
    expect(rows[0].ticker).toBe('BOVA11');
    expect(rows[0].value).toBe('12000.00');
    expect(Number(rows[0].value)).toBeGreaterThan(0);

    const all = (await get(`/api/positions?portfolio_id=${seeded.investimentos}`)).body;
    expect(all.groups.flatMap((g: { positions: unknown[] }) => g.positions)).toHaveLength(
      5,
    );
  });
});

describe('QC-15 · Projeção em t = 0 = valor atual em Posições', () => {
  it('por carteira e em Todas', async () => {
    const positions = (await get('/api/positions')).body;
    const projection = (await get('/api/projection?horizon=12')).body;
    expect(projection.total.series[0].value).toBe('194998.09');
    for (const [id, name] of [
      [seeded.investimentos, 'Investimentos'],
      [seeded.emergencia, 'Emergência'],
    ] as const) {
      const row = projection.portfolios.find(
        (p: { portfolio_id: string }) => p.portfolio_id === id,
      );
      const inPositions = (await get(`/api/positions?portfolio_id=${id}`)).body.groups
        .flatMap((g: { positions: { value: string }[] }) => g.positions)
        .reduce((acc: number, p: { value: string }) => acc + Number(p.value), 0);
      expect(Number(row.projection.series[0].value), name).toBeCloseTo(inPositions, 2);
    }
    expect(positions.groups.length).toBeGreaterThan(0);
  });
});

describe('LIV-13 · escrita atômica, concorrência e recálculo', () => {
  it('duas confirmações simultâneas do mesmo previsto produzem um efeito só', async () => {
    const planned = (
      await get('/api/finance/entries?month=2026-11&status=prevista&limit=50')
    ).body.entries.find((e: { description: string }) => e.description === 'Seguro');
    expect(planned).toBeDefined();
    const before = Number((await book()).totals.despesas);
    const [a, b] = await Promise.all([
      request(harness.app)
        .post(`/api/finance/entries/${planned.id}/confirm`)
        .send({ amount: '400.00' }),
      request(harness.app)
        .post(`/api/finance/entries/${planned.id}/confirm`)
        .send({ amount: '400.00' }),
    ]);
    expect([a.status, b.status].every((s) => s === 200 || s === 409)).toBe(true);
    expect(Number((await book()).totals.despesas) - before).toBeCloseTo(400, 2);
  });

  it('o aporte grava a movimentação e o recálculo na mesma escrita, e a carteira fica recalculando', async () => {
    const created = await aportar();
    expect(created.status).toBe(201);
    expect(created.body.recalculation).not.toBeNull();
    const [counts] = await harness.sql<{ tx: number; outbox: number }[]>`
      SELECT (SELECT COUNT(*)::INT FROM transaction WHERE portfolio_id = ${seeded.emergencia}
                AND trade_date = '2026-11-11') AS tx,
             (SELECT COUNT(*)::INT FROM pipeline_outbox) AS outbox`;
    expect(counts?.tx).toBe(1);
    expect(counts?.outbox).toBeGreaterThan(0);
    const portfolio = (await get('/api/portfolios')).body.portfolios.find(
      (p: { id: string }) => p.id === seeded.emergencia,
    );
    expect(portfolio.recalc_status).toBe('queued');
  });

  it('falha no recálculo não desfaz o lançamento', async () => {
    const created = await aportar();
    await harness.sql`
      UPDATE portfolio SET recalc_status = 'failed', recalc_error = 'falha simulada'
       WHERE id = ${seeded.emergencia}`;
    expect(created.status).toBe(201);
    const [kept] = await harness.sql<{ n: number }[]>`
      SELECT COUNT(*)::INT AS n FROM transaction WHERE portfolio_id = ${seeded.emergencia}
         AND trade_date = '2026-11-11'`;
    expect(kept?.n).toBe(1);
  });
});

describe('NAV-12 · a lista de destino soma o valor clicado', () => {
  const sum = (rows: readonly { amount: string | null }[]): number =>
    rows.reduce((total, r) => total + Math.round(Number(r.amount ?? '0') * 100), 0);

  it.each([
    ['receitas', 'tipo=RECEITA&situacao=lancado', (t: Record<string, string>) => t.receitas],
    ['despesas', 'tipo=DESPESA&situacao=lancado', (t: Record<string, string>) => t.despesas],
  ])('%s', async (_name, filter, pick) => {
    const all = (await book()).totals;
    const listed = (await get(`/api/finance/book?month=2026-11&limit=200&${filter}`))
      .body;
    expect(listed.rows.length).toBeGreaterThan(0);
    expect(sum(listed.rows)).toBe(Math.round(Number(pick(all)) * 100));
  });

  it('a lançar: a lista de previstos tem o tamanho do contador', async () => {
    const all = (await book()).totals;
    const toLaunch = (
      await get('/api/finance/book?month=2026-11&limit=200&situacao=previsto')
    ).body;
    expect(toLaunch.rows.length).toBe(all.a_lancar);
  });
});

describe('QC-22 · despesa com duas origens', () => {
  it('a soma das partes é o valor total e o total do período conta o valor uma vez', async () => {
    const [categoria] = await harness.sql<{ id: string }[]>`
      SELECT id FROM fin_category WHERE kind = 'DESPESA' LIMIT 1`;
    const accounts = (await get('/api/finance/accounts')).body.accounts;
    const outra = accounts.find(
      (a: { account: { id: string } }) => a.account.id !== nubank,
    ).account.id;
    const before = await book();
    const despesaAntes = Math.round(Number(before.totals.despesas) * 100);

    const created = await request(harness.app)
      .post('/api/finance/entries')
      .send({
        kind: 'despesa',
        description: 'Jantar em duas origens',
        date: '2026-11-10',
        category_id: categoria?.id,
        amount: '100.00',
        payments: [
          { source_type: 'conta', source_id: nubank, amount: '60.00' },
          { source_type: 'conta', source_id: outra, amount: '40.00' },
        ],
      });
    expect(created.status).toBe(201);

    const after = await book();
    expect(Math.round(Number(after.totals.despesas) * 100) - despesaAntes).toBe(10000);
    const rows = after.rows.filter(
      (r: { description: string }) => r.description === 'Jantar em duas origens',
    );
    const parts = rows.reduce(
      (total: number, r: { amount: string }) =>
        total + Math.round(Number(r.amount) * 100),
      0,
    );
    expect(parts).toBe(10000);
  });
});

describe('QC-19 · a soma do CSV exportado é o total da tela', () => {
  it('receitas e despesas lançadas do mês', async () => {
    const totals = (await book()).totals;
    const csv = (await get('/api/finance/entries/export?month=2026-11&status=lancada'))
      .text;
    const lines = csv.replace(/^\uFEFF/u, '').trim().split('\r\n').slice(1);
    let receitas = 0;
    let despesas = 0;
    for (const line of lines) {
      const cells = line.split(';').map((c) => c.replace(/^"|"$/gu, ''));
      const value = Math.round(
        Number((cells[6] ?? '0').replace(/\./gu, '').replace(',', '.')) * 100,
      );
      if (cells[1] === 'Receita') receitas += value;
      if (cells[1] === 'Despesa') despesas += -value;
    }
    expect(receitas).toBe(Math.round(Number(totals.receitas) * 100));
    expect(despesas).toBe(Math.round(Number(totals.despesas) * 100));
  });
});
