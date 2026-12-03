BEGIN;

CREATE TABLE account_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    account_id UUID NOT NULL
        REFERENCES accounts(id) ON DELETE RESTRICT,

    order_id UUID
        REFERENCES orders(id) ON DELETE RESTRICT,

    related_account_id UUID
        REFERENCES accounts(id) ON DELETE RESTRICT,

    type TEXT NOT NULL CHECK (
        type IN (
            'REFUND',
            'TRANSFER',
            'INITIAL_BALANCE',
            'ADJUSTMENT'
        )
    ),

    amount NUMERIC(12,2) NOT NULL
        CHECK (amount <> 0),

    reason TEXT,

    operation_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (
        (type = 'REFUND'
            AND order_id IS NOT NULL
            AND amount < 0
            AND related_account_id IS NULL)
        OR
        (type = 'TRANSFER'
            AND order_id IS NULL
            AND related_account_id IS NOT NULL
            AND related_account_id <> account_id
            AND amount > 0)
        OR
        (type = 'INITIAL_BALANCE'
            AND order_id IS NULL
            AND related_account_id IS NULL
            AND amount > 0)
        OR
        (type = 'ADJUSTMENT'
            AND order_id IS NULL
            AND related_account_id IS NULL
            AND reason IS NOT NULL
            AND TRIM(reason) <> '')
    )
);

CREATE TABLE payment_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    payment_id UUID NOT NULL,

    order_id UUID NOT NULL
        REFERENCES orders(id) ON DELETE RESTRICT,

    action TEXT NOT NULL CHECK (
        action IN ('UPDATE', 'DELETE')
    ),

    old_data JSONB NOT NULL,

    new_data JSONB,

    reason TEXT NOT NULL
        CHECK (TRIM(reason) <> ''),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (
        (action = 'UPDATE' AND new_data IS NOT NULL)
        OR
        (action = 'DELETE' AND new_data IS NULL)
    )
);

CREATE UNIQUE INDEX idx_account_initial_balance
    ON account_transactions (account_id)
    WHERE type = 'INITIAL_BALANCE';

CREATE INDEX idx_transactions_user_date
    ON account_transactions (user_id, operation_date);

CREATE INDEX idx_transactions_account
    ON account_transactions (account_id);

CREATE INDEX idx_transactions_related_account
    ON account_transactions (related_account_id);

CREATE INDEX idx_transactions_order
    ON account_transactions (order_id);

CREATE INDEX idx_payment_history_payment
    ON payment_history (payment_id);

CREATE INDEX idx_payments_order
    ON payments (order_id);

CREATE INDEX idx_payments_account
    ON payments (account_id);

CREATE INDEX idx_payments_date
    ON payments (payment_date);

COMMIT;
