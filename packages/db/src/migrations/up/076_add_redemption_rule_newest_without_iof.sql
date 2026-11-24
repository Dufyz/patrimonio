-- A regra do Itaú: os lotes que já não pagam IOF, do mais novo para o mais antigo;
-- os que ainda pagam IOF por último.
ALTER TYPE redemption_rule ADD VALUE IF NOT EXISTS 'newest_without_iof';
