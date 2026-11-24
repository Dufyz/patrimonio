-- A divisão de uma despesa entre duas origens deixa de existir: a parte que vinha
-- de outra conta agora é uma transferência (recorrente ou não).
-- Previstos divididos passam a sair inteiros da primeira origem. Lançados ficam
-- como estão: são histórico e já mexeram nos saldos.
UPDATE fin_entry_payment p
   SET amount = e.amount
  FROM fin_entry e
 WHERE p.entry_id = e.id
   AND e.status = 'PREVISTA'
   AND p.position = 1
   AND EXISTS (
     SELECT 1 FROM fin_entry_payment q WHERE q.entry_id = e.id AND q.position > 1
   );
DELETE FROM fin_entry_payment p
 USING fin_entry e
 WHERE p.entry_id = e.id
   AND e.status = 'PREVISTA'
   AND p.position > 1;

-- O recorrente perde a segunda origem: a primeira passa a cobrir o valor todo.
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_transfer_coherent;
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_split_coherent;
ALTER TABLE fin_recurring DROP CONSTRAINT fin_recurring_second_source_type_valid;
ALTER TABLE fin_recurring
  DROP COLUMN split,
  DROP COLUMN second_source_type,
  DROP COLUMN second_source_id,
  DROP COLUMN covers_up_to;
ALTER TABLE fin_recurring ADD CONSTRAINT fin_recurring_transfer_coherent CHECK (
  (kind = 'TRANSFERENCIA' AND category_id IS NULL AND to_account_id IS NOT NULL
    AND source_type = 'CONTA' AND source_id <> to_account_id)
  OR (kind <> 'TRANSFERENCIA' AND category_id IS NOT NULL AND to_account_id IS NULL)
);
