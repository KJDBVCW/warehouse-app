CREATE TABLE bank_loan_agreements (
  id INTEGER PRIMARY KEY,
  agreement_no TEXT NOT NULL UNIQUE COLLATE NOCASE,
  lender TEXT NOT NULL,
  account_id INTEGER NOT NULL REFERENCES money_accounts(id),
  signed_date TEXT NOT NULL,
  maturity_date TEXT NOT NULL CHECK(maturity_date >= signed_date),
  principal_limit INTEGER NOT NULL CHECK(principal_limit > 0),
  note TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled'))
);
CREATE TABLE bank_loan_movements (
  id INTEGER PRIMARY KEY,
  agreement_id INTEGER NOT NULL REFERENCES bank_loan_agreements(id),
  entry_id INTEGER NOT NULL UNIQUE REFERENCES money_entries(id),
  principal INTEGER NOT NULL CHECK(principal > 0),
  created_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_bank_loan_movements_agreement ON bank_loan_movements(agreement_id);
