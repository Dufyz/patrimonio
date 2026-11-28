-- V5 · recorrente de aporte deixa de existir: só RECEITA e DESPESA.
DELETE FROM fin_entry WHERE recurring_id IN (SELECT id FROM fin_recurring WHERE kind = 'APORTE');
DELETE FROM fin_recurring WHERE kind = 'APORTE';
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_aporte_coherent;
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_kind_valid;
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_kind_valid CHECK (kind IN ('RECEITA', 'DESPESA'));
ALTER TABLE fin_recurring ALTER COLUMN category_id SET NOT NULL;
