UPDATE asset SET redemption_rule = 'newest_first' WHERE redemption_rule = 'newest_without_iof';
ALTER TYPE redemption_rule RENAME TO redemption_rule_old;
CREATE TYPE redemption_rule AS ENUM ('oldest_first', 'newest_first');
ALTER TABLE asset
  ALTER COLUMN redemption_rule TYPE redemption_rule
  USING redemption_rule::TEXT::redemption_rule;
DROP TYPE redemption_rule_old;
