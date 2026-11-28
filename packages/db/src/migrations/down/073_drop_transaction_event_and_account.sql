ALTER TABLE transaction
  ADD COLUMN event_id   UUID,
  ADD COLUMN account_id UUID;
CREATE INDEX transaction_event_idx ON transaction (event_id) WHERE event_id IS NOT NULL;
