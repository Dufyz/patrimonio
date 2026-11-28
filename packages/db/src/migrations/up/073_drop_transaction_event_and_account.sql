DROP INDEX transaction_event_idx;
ALTER TABLE transaction DROP COLUMN event_id, DROP COLUMN account_id;
