BEGIN;

ALTER TABLE products
    ADD COLUMN icon_key TEXT;

ALTER TABLE products
    ADD CONSTRAINT products_name_not_empty
        CHECK (TRIM(name) <> ''),
    ADD CONSTRAINT products_price_positive
        CHECK (price > 0);

CREATE INDEX idx_products_user_active
    ON products (user_id, is_active);

COMMIT;
