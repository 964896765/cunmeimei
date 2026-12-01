ALTER TABLE charity_ledger ADD COLUMN receipt_reference varchar(80);
ALTER TABLE charity_ledger ADD CONSTRAINT charity_refund_receipt_check
 CHECK (receipt_reference IS NULL OR (kind='refund' AND receipt_reference<>reference));
ALTER TABLE charity_ledger ADD CONSTRAINT charity_refund_receipt_fk
 FOREIGN KEY(project_id,receipt_reference) REFERENCES charity_ledger(project_id,reference);
CREATE INDEX charity_refund_receipt_lookup ON charity_ledger(project_id,receipt_reference) WHERE receipt_reference IS NOT NULL;
