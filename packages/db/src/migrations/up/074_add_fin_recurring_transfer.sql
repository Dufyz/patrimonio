-- Transferência recorrente: conta → conta, sem categoria, e o vínculo da
-- transferência gerada com o recorrente que a gerou.
ALTER TABLE fin_recurring ADD COLUMN to_account_id UUID REFERENCES fin_account (id);
ALTER TABLE fin_recurring ALTER COLUMN category_id DROP NOT NULL;
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_kind_valid;
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_kind_valid
  CHECK (kind IN ('RECEITA', 'DESPESA', 'TRANSFERENCIA'));
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_transfer_coherent CHECK (
  (kind = 'TRANSFERENCIA' AND category_id IS NULL AND to_account_id IS NOT NULL
    AND source_type = 'CONTA' AND source_id <> to_account_id AND NOT split)
  OR (kind <> 'TRANSFERENCIA' AND category_id IS NOT NULL AND to_account_id IS NULL)
);

ALTER TABLE fin_movement
  ADD COLUMN recurring_id UUID REFERENCES fin_recurring (id) ON DELETE SET NULL;
CREATE INDEX fin_movement_recurring_date_idx ON fin_movement (recurring_id, date)
  WHERE recurring_id IS NOT NULL;
