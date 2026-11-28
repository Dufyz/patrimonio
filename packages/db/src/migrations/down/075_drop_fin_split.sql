-- As colunas voltam vazias (nenhum recorrente dividido); as partes removidas dos
-- previstos não voltam.
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_transfer_coherent;
ALTER TABLE fin_recurring
  ADD COLUMN split BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN second_source_type TEXT,
  ADD COLUMN second_source_id UUID,
  ADD COLUMN covers_up_to NUMERIC(18,2);
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_second_source_type_valid
  CHECK (second_source_type IS NULL OR second_source_type IN ('CONTA', 'CARTAO'));
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_split_coherent CHECK (
  (NOT split AND second_source_type IS NULL AND second_source_id IS NULL AND covers_up_to IS NULL)
  OR (split AND second_source_type IS NOT NULL AND second_source_id IS NOT NULL
      AND covers_up_to IS NOT NULL AND covers_up_to > 0 AND covers_up_to < amount
      AND NOT (second_source_type = source_type AND second_source_id = source_id))
);
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_transfer_coherent CHECK (
  (kind = 'TRANSFERENCIA' AND category_id IS NULL AND to_account_id IS NOT NULL
    AND source_type = 'CONTA' AND source_id <> to_account_id AND NOT split)
  OR (kind <> 'TRANSFERENCIA' AND category_id IS NOT NULL AND to_account_id IS NULL)
);
