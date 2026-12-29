ALTER TABLE money_accounts ADD COLUMN bank_name TEXT;
ALTER TABLE money_accounts ADD COLUMN bank_branch TEXT;
ALTER TABLE money_accounts ADD COLUMN account_number TEXT;
ALTER TABLE money_accounts ADD COLUMN account_holder TEXT;
ALTER TABLE money_accounts ADD COLUMN custodian TEXT;
ALTER TABLE money_accounts ADD COLUMN ledger_account TEXT;
ALTER TABLE money_accounts ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE money_accounts ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX uq_money_bank_identity ON money_accounts(bank_name COLLATE NOCASE, account_number COLLATE NOCASE)
  WHERE kind = 'bank' AND account_number IS NOT NULL;

ALTER TABLE money_entries ADD COLUMN counterparty_name TEXT;
ALTER TABLE money_entries ADD COLUMN counterparty_address TEXT;
ALTER TABLE money_entries ADD COLUMN original_document_count INTEGER CHECK (original_document_count >= 0);
