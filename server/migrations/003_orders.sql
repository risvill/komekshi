BEGIN;

ALTER TABLE orders
    ADD COLUMN previous_status TEXT,
    ADD COLUMN completed_at TIMESTAMPTZ,
    ADD COLUMN cancelled_at TIMESTAMPTZ;

ALTER TABLE orders
    ADD CONSTRAINT orders_previous_status_valid
    CHECK (
        previous_status IN (
            'DRAFT',
            'ACCEPTED',
            'IN_PROGRESS',
            'AWAITING_PICKUP',
            'COMPLETED',
            'CANCELLED'
        )
    );

ALTER TABLE orders
    ADD CONSTRAINT orders_required_client
    CHECK (
        status IN ('DRAFT', 'CANCELLED')
        OR client_id IS NOT NULL
    );

ALTER TABLE orders
    ADD CONSTRAINT orders_required_date
    CHECK (
        status IN ('DRAFT', 'CANCELLED')
        OR order_date IS NOT NULL
    );

ALTER TABLE orders
    ADD CONSTRAINT orders_delivery_address_required
    CHECK (
        status IN ('DRAFT', 'CANCELLED')
        OR delivery_type IS DISTINCT FROM 'DELIVERY'
        OR (
            address IS NOT NULL
            AND TRIM(address) <> ''
        )
    );

ALTER TABLE orders
    ADD CONSTRAINT orders_discount_limit
    CHECK (
        discount_type IS NULL
        OR (
            discount_type = 'PERCENT'
            AND discount_value IS NOT NULL
            AND discount_value BETWEEN 0 AND 100
        )
        OR (
            discount_type = 'FIXED'
            AND discount_value IS NOT NULL
            AND discount_value BETWEEN 0 AND subtotal
        )
    );

CREATE INDEX idx_orders_user_date
    ON orders (user_id, order_date);

CREATE INDEX idx_orders_user_status
    ON orders (user_id, status);

CREATE INDEX idx_orders_client
    ON orders (client_id);

CREATE INDEX idx_order_items_order
    ON order_items (order_id);

CREATE INDEX idx_order_items_product
    ON order_items (product_id);

COMMIT;
