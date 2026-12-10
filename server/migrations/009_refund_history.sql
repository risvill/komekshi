BEGIN;
CREATE TABLE IF NOT EXISTS refund_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 order_id uuid NOT NULL REFERENCES orders(id),
 refund_id uuid NOT NULL,
 action text NOT NULL CHECK (action IN ('UPDATE','DELETE')),
 old_data jsonb NOT NULL,
 new_data jsonb,
 reason text NOT NULL CHECK (length(trim(reason)) > 0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refund_history_order_idx ON refund_history(user_id,order_id,created_at DESC);
COMMIT;
