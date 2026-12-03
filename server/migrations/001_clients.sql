BEGIN;

ALTER TABLE clients
    ALTER COLUMN phone SET NOT NULL;

ALTER TABLE clients
    ADD CONSTRAINT clients_name_not_empty
        CHECK (TRIM(name) <> ''),
    ADD CONSTRAINT clients_phone_not_empty
        CHECK (TRIM(phone) <> '');

ALTER TABLE clients
    ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX idx_clients_user_active
    ON clients (user_id, is_active);

CREATE INDEX idx_clients_normalized_phone
    ON clients (
        user_id,
        (REGEXP_REPLACE(phone, '[^0-9]', '', 'g'))
    );

COMMIT;
