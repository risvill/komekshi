BEGIN;

CREATE TABLE idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,

    request_key TEXT NOT NULL
        CHECK (TRIM(request_key) <> ''),

    operation TEXT NOT NULL,

    request_hash TEXT NOT NULL,

    response_status INTEGER,

    response_body JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    completed_at TIMESTAMPTZ,

    UNIQUE (user_id, request_key)
);

CREATE INDEX idx_idempotency_created_at
    ON idempotency_keys (created_at);

ALTER TABLE orders
    DROP CONSTRAINT orders_client_id_fkey,
    ADD CONSTRAINT orders_client_id_fkey
        FOREIGN KEY (client_id)
        REFERENCES clients(id)
        ON DELETE RESTRICT;

ALTER TABLE order_items
    DROP CONSTRAINT order_items_product_id_fkey,
    ADD CONSTRAINT order_items_product_id_fkey
        FOREIGN KEY (product_id)
        REFERENCES products(id)
        ON DELETE RESTRICT;

ALTER TABLE payments
    DROP CONSTRAINT payments_order_id_fkey,
    ADD CONSTRAINT payments_order_id_fkey
        FOREIGN KEY (order_id)
        REFERENCES orders(id)
        ON DELETE RESTRICT;

COMMIT;
