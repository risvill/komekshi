BEGIN;

ALTER TABLE tasks
    ADD CONSTRAINT tasks_title_not_empty
        CHECK (TRIM(title) <> '');

CREATE INDEX idx_tasks_user_status
    ON tasks (user_id, status);

CREATE INDEX idx_tasks_user_deadline
    ON tasks (user_id, deadline);

CREATE INDEX idx_task_orders_order
    ON task_orders (order_id);

COMMIT;
