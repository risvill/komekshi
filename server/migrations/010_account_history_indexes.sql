BEGIN;
CREATE INDEX IF NOT EXISTS idx_payments_account_history ON public.payments (account_id, payment_date DESC, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_account_history ON public.account_transactions (user_id, account_id, operation_date DESC, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_incoming_history ON public.account_transactions (user_id, related_account_id, operation_date DESC, created_at DESC, id DESC) WHERE type = 'TRANSFER';
COMMIT;
