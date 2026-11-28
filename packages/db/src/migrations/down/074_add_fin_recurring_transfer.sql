DROP INDEX IF EXISTS fin_movement_recurring_date_idx;
ALTER TABLE fin_movement DROP COLUMN recurring_id;

DELETE FROM fin_recurring WHERE kind = 'TRANSFERENCIA';
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_transfer_coherent;
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_kind_valid;
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_kind_valid CHECK (kind IN ('RECEITA', 'DESPESA'));
ALTER TABLE fin_recurring ALTER COLUMN category_id SET NOT NULL;
ALTER TABLE fin_recurring DROP COLUMN to_account_id;
