-- V5 · o aporte deixa de ser movimento da conta: vira despesa na categoria "Investimentos".
DO $$
DECLARE
  cat_id UUID;
  mov    RECORD;
  entry_id UUID;
  affected TEXT;
BEGIN
  SELECT id INTO cat_id FROM fin_category WHERE kind = 'DESPESA' AND LOWER(name) = 'investimentos';
  IF cat_id IS NULL AND EXISTS (SELECT 1 FROM fin_movement WHERE kind = 'APORTE') THEN
    cat_id := gen_random_uuid();
    INSERT INTO fin_category (id, name, kind, color) VALUES (cat_id, 'Investimentos', 'DESPESA', '#6366F1');
  END IF;

  FOR mov IN SELECT * FROM fin_movement WHERE kind = 'APORTE' LOOP
    entry_id := gen_random_uuid();
    INSERT INTO fin_entry (id, kind, description, date, category_id, amount, status, note, is_demo)
    VALUES (entry_id, 'DESPESA', mov.description, mov.date, cat_id, ABS(mov.amount), 'LANCADA', mov.note, mov.is_demo);
    INSERT INTO fin_entry_payment (id, entry_id, source_type, source_id, amount, position, is_demo)
    VALUES (gen_random_uuid(), entry_id, 'CONTA', mov.account_id, ABS(mov.amount), 1, mov.is_demo);
  END LOOP;

  SELECT STRING_AGG(DISTINCT a.name, ', ') INTO affected
    FROM fin_movement m JOIN fin_account a ON a.id = m.account_id
   WHERE m.kind IN ('RESGATE', 'PROVENTO');
  IF affected IS NOT NULL THEN
    RAISE NOTICE 'V5: resgates e proventos descartados nas contas: %', affected;
  END IF;

  DELETE FROM fin_movement WHERE kind IN ('APORTE', 'RESGATE', 'PROVENTO');
END
$$;
