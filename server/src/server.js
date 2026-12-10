const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { createHash } = require('node:crypto');
const pool = require('./db');
const authMiddleware = require('./authMiddleware');
const {
  getRandomProductIcon
} = require('./productIcons');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({
    message: 'Komekshi server is running'
  });
});

app.get('/db-test', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW()');

    res.json({
      message: 'Database connection works',
      time: result.rows[0].now
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: 'Database connection failed'
    });
  }
});

app.get('/clients', authMiddleware, async (req, res) => {
  try {
    const search =
      typeof req.query.search === 'string'
        ? req.query.search.trim()
        : '';

    const searchPhone = normalizeClientPhone(search);

    const archived = req.query.archived === 'true';

    const result = await pool.query(
      `
      SELECT
        c.id,
        c.name,
        c.phone,
        c.is_active,
        c.created_at,
        c.updated_at,

        (
          SELECT COUNT(*)
          FROM orders o
          WHERE o.client_id = c.id
            AND o.user_id = $1
            AND o.status = 'COMPLETED'
        ) AS completed_orders_count

      FROM clients c

      WHERE c.user_id = $1
        AND c.is_active = $2
        AND (
          $3 = ''
          OR STRPOS(LOWER(c.name), LOWER($3)) > 0
          OR (
            $4 <> ''
            AND STRPOS(
              CASE
                WHEN REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g')
                    ~ '^8[0-9]{10}$'
                THEN '7' || SUBSTRING(
                  REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g')
                  FROM 2
                )
                ELSE REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g')
              END,
              $4
            ) > 0
          )
        )

      ORDER BY LOWER(c.name) ASC, c.id ASC
      `,
      [
        req.user.id,
        !archived,
        search,
        searchPhone
      ]
    );

    res.json(result.rows);

  } catch (error) {
    console.error('Failed to fetch clients:', error);

    res.status(500).json({
      message: 'Не удалось загрузить список клиентов'
    });
  }
});
function normalizeClientPhone(phone) {
  const digits = phone.replace(/[^0-9]/g, '');

  if (digits.length === 11 && digits.startsWith('8')) {
    return '7' + digits.slice(1);
  }

  return digits;
}

app.post('/clients', authMiddleware, async (req, res) => {
  const { name, phone, allow_duplicate } = req.body;

  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({
      message: 'Введите имя клиента'
    });
  }

  if (typeof phone !== 'string' || !phone.trim()) {
    return res.status(400).json({
      message: 'Введите номер телефона'
    });
  }

  const normalizedPhone = normalizeClientPhone(phone);

  if (normalizedPhone.length < 7 || normalizedPhone.length > 15) {
    return res.status(400).json({
      message: 'Введите корректный номер телефона'
    });
  }

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [req.user.id]
    );

    const duplicates = await db.query(
      `
      SELECT id, name, phone, is_active
      FROM clients
      WHERE user_id = $1
        AND CASE
          WHEN REGEXP_REPLACE(phone, '[^0-9]', '', 'g')
               ~ '^8[0-9]{10}$'
          THEN '7' || SUBSTRING(
            REGEXP_REPLACE(phone, '[^0-9]', '', 'g')
            FROM 2
          )
          ELSE REGEXP_REPLACE(phone, '[^0-9]', '', 'g')
        END = $2
      ORDER BY is_active DESC, name ASC
      `,
      [req.user.id, normalizedPhone]
    );

    if (
      duplicates.rows.length > 0 &&
      allow_duplicate !== true
    ) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'DUPLICATE_CLIENT_PHONE',
        message: 'Клиент с таким номером телефона уже существует',
        duplicates: duplicates.rows
      });
    }

    const result = await db.query(
      `
      INSERT INTO clients (
        id,
        user_id,
        name,
        phone,
        is_active
      )
      VALUES (
        gen_random_uuid(),
        $1,
        $2,
        $3,
        true
      )
      RETURNING
        id,
        name,
        phone,
        is_active,
        created_at,
        updated_at
      `,
      [
        req.user.id,
        name.trim(),
        phone.trim()
      ]
    );

    await db.query('COMMIT');

    return res.status(201).json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    console.error('Failed to create client:', error);

    return res.status(500).json({
      message: 'Не удалось создать клиента'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});

app.get('/clients/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;

  try {
    const clientResult = await pool.query(
  `
  SELECT
    id,
    name,
    phone,
    is_active,
    created_at,
    updated_at
  FROM clients
  WHERE id = $1
    AND user_id = $2
  `,
  [id, req.user.id]
);

    if (clientResult.rows.length === 0) {
      return res.status(404).json({
        message: 'Клиент не найден',
      });
    }

    const ordersResult = await pool.query(
      `
      SELECT
        o.id,
        o.status,
        o.total,
        o.order_date,
        o.order_time,
        o.delivery_type,
        o.address,
        o.created_at,

        COALESCE(
          json_agg(
            json_build_object(
              'id', oi.id,
              'name', oi.name,
              'quantity', oi.quantity,
              'price', oi.price,
              'unit', oi.unit,
              'pieces_per_portion', oi.pieces_per_portion
            )
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'
        ) AS items

      FROM orders o

      LEFT JOIN order_items oi
        ON oi.order_id = o.id

      WHERE o.client_id = $1
        AND o.user_id = $2

      GROUP BY o.id

      ORDER BY
        o.order_date DESC NULLS LAST,
        o.order_time DESC NULLS LAST,
        o.created_at DESC
      `,
      [id, req.user.id]
    );

    const orders = ordersResult.rows;

const addressesResult = await pool.query(
  `
  SELECT
    id,
    client_id,
    label,
    address,
    last_used_at,
    created_at,
    updated_at
  FROM client_addresses
  WHERE client_id = $1
  ORDER BY
    last_used_at DESC NULLS LAST,
    created_at DESC,
    id
  `,
  [id]
);

const addresses = addressesResult.rows;

res.json({
  client: clientResult.rows[0],
  orders,
  addresses,
  latest_address: addresses[0]?.address || null,
});
  } catch (error) {
    console.error('Failed to get client details:', error);

    res.status(500).json({
      message: 'Не удалось загрузить данные клиента',
    });
  }
});

app.patch('/clients/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { name, phone, allow_duplicate } = req.body;

  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({
      message: 'Введите имя клиента'
    });
  }

  if (typeof phone !== 'string' || !phone.trim()) {
    return res.status(400).json({
      message: 'Введите номер телефона'
    });
  }

  const normalizedPhone = normalizeClientPhone(phone);

  if (normalizedPhone.length < 7 || normalizedPhone.length > 15) {
    return res.status(400).json({
      message: 'Введите корректный номер телефона'
    });
  }

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [req.user.id]
    );

    const existing = await db.query(
      `
      SELECT id, phone, is_active
      FROM clients
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, req.user.id]
    );

    if (existing.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Клиент не найден'
      });
    }

    const currentClient = existing.rows[0];

    const phoneChanged =
      normalizeClientPhone(currentClient.phone || '') !==
      normalizedPhone;

    if (phoneChanged && allow_duplicate !== true) {
      const duplicates = await db.query(
        `
        SELECT id, name, phone, is_active
        FROM clients
        WHERE user_id = $1
          AND id <> $2
          AND CASE
            WHEN REGEXP_REPLACE(phone, '[^0-9]', '', 'g')
                 ~ '^8[0-9]{10}$'
            THEN '7' || SUBSTRING(
              REGEXP_REPLACE(phone, '[^0-9]', '', 'g')
              FROM 2
            )
            ELSE REGEXP_REPLACE(phone, '[^0-9]', '', 'g')
          END = $3
        ORDER BY is_active DESC, name ASC
        `,
        [req.user.id, id, normalizedPhone]
      );

      if (duplicates.rows.length > 0) {
        await db.query('ROLLBACK');

        return res.status(409).json({
          code: 'DUPLICATE_CLIENT_PHONE',
          message: 'Клиент с таким номером телефона уже существует',
          duplicates: duplicates.rows
        });
      }
    }

    const result = await db.query(
      `
      UPDATE clients
      SET
        name = $1,
        phone = $2,
        updated_at = NOW()
      WHERE id = $3
        AND user_id = $4
      RETURNING
        id,
        name,
        phone,
        is_active,
        created_at,
        updated_at
      `,
      [
        name.trim(),
        phone.trim(),
        id,
        req.user.id
      ]
    );

    await db.query('COMMIT');

    return res.json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    console.error('Failed to update client:', error);

    return res.status(500).json({
      message: 'Не удалось обновить клиента'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});
// Архивирование клиента

app.patch('/clients/:id/archive', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    const clientResult = await db.query(
      `
      SELECT id, name, is_active
      FROM clients
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (clientResult.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Клиент не найден'
      });
    }

    const currentClient = clientResult.rows[0];

    if (!currentClient.is_active) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        message: 'Клиент уже находится в архиве'
      });
    }

    // Проверяем черновики и незавершённые заказы

    const activeOrdersResult = await db.query(
      `
      SELECT id, status, order_date, total
      FROM orders
      WHERE client_id = $1
        AND user_id = $2
        AND status IN (
          'DRAFT',
          'ACCEPTED',
          'IN_PROGRESS',
          'AWAITING_PICKUP'
        )
      ORDER BY order_date ASC NULLS LAST
      `,
      [id, userId]
    );

    if (activeOrdersResult.rows.length > 0) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'CLIENT_HAS_ACTIVE_ORDERS',
        message: 'Нельзя архивировать клиента, пока у него есть черновики или незавершённые заказы',
        orders: activeOrdersResult.rows
      });
    }

    // Проверяем задолженность с учётом возвратов

    const debtResult = await db.query(
      `
      WITH order_balances AS (
        SELECT
          o.id,
          o.order_date,
          o.total,

          COALESCE(
            (
              SELECT SUM(p.amount)
              FROM payments p
              WHERE p.order_id = o.id
            ),
            0
          ) +

          COALESCE(
            (
              SELECT SUM(t.amount)
              FROM account_transactions t
              WHERE t.order_id = o.id
                AND t.user_id = $2
                AND t.type = 'REFUND'
            ),
            0
          ) AS paid_amount

        FROM orders o

        WHERE o.client_id = $1
          AND o.user_id = $2
          AND o.status = 'COMPLETED'
      )

      SELECT
        id,
        order_date,
        total,
        paid_amount,

        GREATEST(
          total - paid_amount,
          0
        ) AS remaining_amount

      FROM order_balances

      WHERE total > paid_amount

      ORDER BY order_date ASC NULLS LAST
      `,
      [id, userId]
    );

    if (debtResult.rows.length > 0) {
      const totalDebt = Number(
        debtResult.rows.reduce(
          (sum, order) =>
            sum + Number(order.remaining_amount),
          0
        ).toFixed(2)
      );

      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'CLIENT_HAS_DEBT',
        message: `У клиента есть задолженность: ${totalDebt} ₸`,
        total_debt: totalDebt,
        orders: debtResult.rows
      });
    }

    // Переносим клиента в архив

    const result = await db.query(
      `
      UPDATE clients
      SET
        is_active = false,
        updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
      RETURNING
        id,
        name,
        phone,
        is_active,
        created_at,
        updated_at
      `,
      [id, userId]
    );

    await db.query('COMMIT');

    return res.json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    console.error('Failed to archive client:', error);

    return res.status(500).json({
      message: 'Не удалось архивировать клиента'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});

// Восстановление клиента из архива

app.patch('/clients/:id/restore', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  try {
    const result = await pool.query(
      `
      UPDATE clients
      SET
        is_active = true,
        updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
        AND is_active = false
      RETURNING
        id,
        name,
        phone,
        is_active,
        created_at,
        updated_at
      `,
      [id, userId]
    );

    if (result.rows.length === 0) {
      const existing = await pool.query(
        `
        SELECT id, is_active
        FROM clients
        WHERE id = $1
          AND user_id = $2
        `,
        [id, userId]
      );

      if (existing.rows.length === 0) {
        return res.status(404).json({
          message: 'Клиент не найден'
        });
      }

      return res.status(409).json({
        code: 'CLIENT_ALREADY_ACTIVE',
        message: 'Клиент уже находится в списке активных клиентов'
      });
    }

    return res.json(result.rows[0]);

  } catch (error) {
    console.error('Failed to restore client:', error);

    return res.status(500).json({
      message: 'Не удалось восстановить клиента'
    });
  }
});

// Окончательное удаление клиента

app.delete('/clients/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');
    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    const clientResult = await db.query(
      `
      SELECT id, name
      FROM clients
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (clientResult.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Клиент не найден'
      });
    }

    // Проверяем наличие заказов

    const ordersResult = await db.query(
      `
      SELECT COUNT(*)::int AS orders_count
      FROM orders
      WHERE client_id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    const ordersCount = ordersResult.rows[0].orders_count;

    if (ordersCount > 0) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'CLIENT_HAS_ORDERS',
        message: 'У клиента есть история заказов. Его можно архивировать, но нельзя удалить',
        orders_count: ordersCount
      });
    }

    // Удаляем клиента

    await db.query(
      `
      DELETE FROM clients
      WHERE id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    await db.query('COMMIT');

    return res.status(204).send();

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    if (error.code === '23503') {
      return res.status(409).json({
        code: 'CLIENT_HAS_ORDERS',
        message: 'Нельзя удалить клиента, связанного с заказами'
      });
    }

    console.error('Failed to delete client:', error);

    return res.status(500).json({
      message: 'Не удалось удалить клиента'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});

// Объединение клиентов

app.post('/clients/merge', authMiddleware, async (req, res) => {
  const { primary_client_id, secondary_client_id, confirm } = req.body;
  const userId = req.user.id;

  if (
    typeof primary_client_id !== 'string' ||
    typeof secondary_client_id !== 'string'
  ) {
    return res.status(400).json({
      message: 'Выберите двух клиентов для объединения'
    });
  }

  if (primary_client_id === secondary_client_id) {
    return res.status(400).json({
      message: 'Нельзя объединить клиента с самим собой'
    });
  }

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // Получаем и блокируем обе карточки клиентов

    const clientsResult = await db.query(
      `
      SELECT
        id,
        name,
        phone,
        is_active,
        created_at,
        updated_at
      FROM clients
      WHERE user_id = $1
        AND id = ANY($2::uuid[])
      ORDER BY id
      FOR UPDATE
      `,
      [
        userId,
        [primary_client_id, secondary_client_id]
      ]
    );

    if (clientsResult.rows.length !== 2) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Один из клиентов не найден'
      });
    }

    const primaryClient = clientsResult.rows.find(
      (client) => client.id === primary_client_id.toLowerCase()
    );

    const secondaryClient = clientsResult.rows.find(
      (client) => client.id === secondary_client_id.toLowerCase()
    );

    // Основной клиент должен быть активным

    if (!primaryClient.is_active) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'PRIMARY_CLIENT_ARCHIVED',
        message: 'Сначала восстановите основного клиента из архива'
      });
    }

    // Получаем количество переносимых заказов

    const ordersResult = await db.query(
      `
      SELECT COUNT(*)::int AS orders_count
      FROM orders
      WHERE client_id = $1
        AND user_id = $2
      `,
      [secondary_client_id, userId]
    );

    // Получаем количество уникальных адресов

    const addressesResult = await db.query(
      `
      SELECT COUNT(*)::int AS addresses_count
      FROM client_addresses source
      WHERE source.client_id = $1
        AND NOT EXISTS (
          SELECT 1
          FROM client_addresses target
          WHERE target.client_id = $2
            AND LOWER(TRIM(target.address)) =
                LOWER(TRIM(source.address))
        )
      `,
      [secondary_client_id, primary_client_id]
    );

    const ordersCount =
      ordersResult.rows[0].orders_count;

    const addressesCount =
      addressesResult.rows[0].addresses_count;

    // Предварительный просмотр объединения

    if (confirm !== true) {
      await db.query('ROLLBACK');

      return res.json({
        confirmation_required: true,
        primary_client: primaryClient,
        secondary_client: secondaryClient,
        orders_to_transfer: ordersCount,
        addresses_to_transfer: addressesCount
      });
    }

    // Переносим все заказы второго клиента

    await db.query(
      `
      UPDATE orders
      SET
        client_id = $1,
        updated_at = NOW()
      WHERE client_id = $2
        AND user_id = $3
      `,
      [
        primary_client_id,
        secondary_client_id,
        userId
      ]
    );

    // Переносим адреса без создания дубликатов

    await db.query(
      `
      INSERT INTO client_addresses (
        client_id,
        label,
        address,
        last_used_at,
        created_at,
        updated_at
      )
      SELECT
        $1,
        label,
        address,
        last_used_at,
        created_at,
        NOW()
      FROM client_addresses
      WHERE client_id = $2

      ON CONFLICT (
        client_id,
        LOWER(TRIM(address))
      )
      DO UPDATE SET
        last_used_at = GREATEST(
          client_addresses.last_used_at,
          EXCLUDED.last_used_at
        ),
        label = COALESCE(
          client_addresses.label,
          EXCLUDED.label
        ),
        updated_at = NOW()
      `,
      [
        primary_client_id,
        secondary_client_id
      ]
    );

    // Удаляем вторую карточку после переноса данных

    await db.query(
      `
      DELETE FROM clients
      WHERE id = $1
        AND user_id = $2
      `,
      [secondary_client_id, userId]
    );

    // Обновляем основную карточку

    const updatedClientResult = await db.query(
      `
      UPDATE clients
      SET updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
      RETURNING
        id,
        name,
        phone,
        is_active,
        created_at,
        updated_at
      `,
      [primary_client_id, userId]
    );

    await db.query('COMMIT');

    return res.json({
      message: 'Клиенты успешно объединены',
      client: updatedClientResult.rows[0],
      transferred_orders: ordersCount,
      transferred_addresses: addressesCount,
      removed_client_id: secondary_client_id
    });

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор клиента'
      });
    }

    console.error('Failed to merge clients:', error);

    return res.status(500).json({
      message: 'Не удалось объединить клиентов'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});
// Получение сохранённых адресов клиента

app.get('/clients/:id/addresses', authMiddleware, async (req, res) => {
  const { id } = req.params;

  try {
    const clientResult = await pool.query(
      `SELECT id FROM clients
       WHERE id = $1 AND user_id = $2`,
      [id, req.user.id]
    );

    if (clientResult.rows.length === 0) {
      return res.status(404).json({
        message: 'Клиент не найден',
      });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        client_id,
        label,
        address,
        last_used_at,
        created_at,
        updated_at
      FROM client_addresses
      WHERE client_id = $1
      ORDER BY
        last_used_at DESC NULLS LAST,
        created_at DESC,
        id
      `,
      [id]
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Failed to get client addresses:', error);

    res.status(500).json({
      message: 'Не удалось загрузить адреса клиента',
    });
  }
});


// Добавление адреса клиента

app.post('/clients/:id/addresses', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { label, address } = req.body;

  if (typeof address !== 'string' || !address.trim()) {
    return res.status(400).json({
      message: 'Укажите адрес',
    });
  }

  if (label != null && typeof label !== 'string') {
    return res.status(400).json({
      message: 'Некорректное название адреса',
    });
  }

  try {
    const result = await pool.query(
      `
      INSERT INTO client_addresses (
        client_id,
        label,
        address
      )
      SELECT
        c.id,
        $3,
        $4
      FROM clients c
      WHERE c.id = $1
        AND c.user_id = $2
      RETURNING *
      `,
      [
        id,
        req.user.id,
        label?.trim() || null,
        address.trim(),
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'Клиент не найден',
      });
    }

    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        message: 'Такой адрес уже сохранён',
      });
    }

    console.error('Failed to create client address:', error);

    res.status(500).json({
      message: 'Не удалось сохранить адрес',
    });
  }
});


// Редактирование адреса клиента

app.patch(
  '/clients/:id/addresses/:addressId',
  authMiddleware,
  async (req, res) => {
    const { id, addressId } = req.params;
    const { label, address } = req.body;

    if (typeof address !== 'string' || !address.trim()) {
      return res.status(400).json({
        message: 'Укажите адрес',
      });
    }

    if (label != null && typeof label !== 'string') {
      return res.status(400).json({
        message: 'Некорректное название адреса',
      });
    }

    try {
      const result = await pool.query(
        `
        UPDATE client_addresses ca
        SET
          label = $1,
          address = $2,
          updated_at = NOW()
        FROM clients c
        WHERE ca.id = $3
          AND ca.client_id = $4
          AND c.id = ca.client_id
          AND c.user_id = $5
        RETURNING ca.*
        `,
        [
          label?.trim() || null,
          address.trim(),
          addressId,
          id,
          req.user.id,
        ]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          message: 'Адрес не найден',
        });
      }

      res.json(result.rows[0]);
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).json({
          message: 'Такой адрес уже сохранён',
        });
      }

      console.error('Failed to update client address:', error);

      res.status(500).json({
        message: 'Не удалось изменить адрес',
      });
    }
  }
);


// Удаление адреса клиента

app.delete(
  '/clients/:id/addresses/:addressId',
  authMiddleware,
  async (req, res) => {
    const { id, addressId } = req.params;

    try {
      const result = await pool.query(
        `
        DELETE FROM client_addresses ca
        USING clients c
        WHERE ca.id = $1
          AND ca.client_id = $2
          AND c.id = ca.client_id
          AND c.user_id = $3
        RETURNING ca.id
        `,
        [
          addressId,
          id,
          req.user.id,
        ]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          message: 'Адрес не найден',
        });
      }

      res.status(204).send();
    } catch (error) {
      console.error('Failed to delete client address:', error);

      res.status(500).json({
        message: 'Не удалось удалить адрес',
      });
    }
  }
);

function orderValidationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

const ORDER_STATUSES = [
  'DRAFT',
  'ACCEPTED',
  'IN_PROGRESS',
  'AWAITING_PICKUP',
  'COMPLETED',
  'CANCELLED'
];

const ACTIVE_ORDER_STATUSES = [
  'ACCEPTED',
  'IN_PROGRESS',
  'AWAITING_PICKUP'
];

const ORDER_STATUS_TRANSITIONS = {
  DRAFT: ['ACCEPTED'],
  ACCEPTED: ['IN_PROGRESS'],
  IN_PROGRESS: ['AWAITING_PICKUP'],
  AWAITING_PICKUP: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: []
};

function validateOrderStatusTransition(
  currentStatus,
  nextStatus
) {
  if (
    !ORDER_STATUSES.includes(currentStatus) ||
    !ORDER_STATUSES.includes(nextStatus)
  ) {
    throw orderValidationError(
      'Недопустимый статус заказа'
    );
  }

  if (currentStatus === nextStatus) {
    return { changed: false };
  }

  if (
    !ORDER_STATUS_TRANSITIONS[currentStatus]
      .includes(nextStatus)
  ) {
    throw orderValidationError(
      'Недопустимый переход между статусами заказа'
    );
  }

  return { changed: true };
}


// Проверка готовности черновика к принятию

async function validateOrderBeforeAcceptance(
  db,
  userId,
  order
) {
  const itemsResult = await db.query(
    `
    SELECT *
    FROM order_items
    WHERE order_id = $1
    ORDER BY created_at ASC, id ASC
    `,
    [order.id]
  );

  const items = itemsResult.rows;

  validateOrderRequiredFields(
    {
      ...order,
      items
    },
    'ACCEPTED'
  );

  // Проверяем дату и время в формате PostgreSQL

  const dateResult = await db.query(
    `
    SELECT
      order_date::text AS order_date,
      order_time::text AS order_time
    FROM orders
    WHERE id = $1
      AND user_id = $2
    `,
    [order.id, userId]
  );

  validateOrderDateTime(
    dateResult.rows[0].order_date,
    dateResult.rows[0].order_time
  );

  // Проверяем клиента и адрес.
  // Исторический адрес повторно не сохраняем.

  await resolveOrderDelivery(
    db,
    userId,
    {
      client_id: order.client_id,
      delivery_type: order.delivery_type,
      address: order.address,
      save_address: false
    },
    'ACCEPTED'
  );

  // Проверяем исторические данные товаров

  for (const item of items) {
    validateOrderItemQuantity(item.quantity);

    const price = Number(item.price);
    const piecesPerPortion = Number(
      item.pieces_per_portion
    );

    if (
      !Number.isFinite(price) ||
      price < 0 ||
      !['piece', 'portion'].includes(item.unit) ||
      !Number.isInteger(piecesPerPortion) ||
      piecesPerPortion <= 0
    ) {
      throw orderValidationError(
        `Некорректные данные товара «${item.name}»`
      );
    }
  }

  // Проверяем итоговую стоимость

  const totals = calculateOrderTotals(
    items,
    order.discount_type,
    order.discount_value
  );

  if (
    totals.subtotal !== Number(order.subtotal) ||
    totals.total !== Number(order.total)
  ) {
    throw orderValidationError(
      'Стоимость заказа не соответствует составу товаров. Откройте редактирование заказа и сохраните изменения'
    );
  }
}


// Получение незавершённых связанных задач

async function getUnfinishedOrderTasks(
  db,
  userId,
  orderId
) {
  const result = await db.query(
    `
    SELECT
      t.id,
      t.title,
      t.status,
      t.deadline,

      (
        SELECT COUNT(*)::int
        FROM task_orders linked
        WHERE linked.task_id = t.id
      ) AS linked_orders_count

    FROM tasks t

    JOIN task_orders current_link
      ON current_link.task_id = t.id

    WHERE current_link.order_id = $1
      AND t.user_id = $2
      AND t.status <> 'DONE'

    ORDER BY
      t.deadline ASC NULLS LAST,
      t.created_at ASC,
      t.id ASC

    FOR UPDATE OF t
    `,
    [orderId, userId]
  );

  return result.rows.map((task) => ({
    ...task,
    is_shared: task.linked_orders_count > 1
  }));
}

function validateOrderRequiredFields(data, status) {
  const {
    client_id,
    order_date,
    delivery_type,
    address,
    address_id,
    items
  } = data;

  const editableStatuses = [
    'DRAFT',
    'ACCEPTED',
    'IN_PROGRESS',
    'AWAITING_PICKUP'
  ];

  if (!editableStatuses.includes(status)) {
    throw orderValidationError(
      'Недопустимый статус заказа'
    );
  }

  if (items !== undefined && !Array.isArray(items)) {
    throw orderValidationError(
      'Некорректный список товаров'
    );
  }

  // Черновик может быть незаполненным

  if (status === 'DRAFT') {
    return;
  }

  // Проверяем обязательные поля активного заказа

  if (!client_id) {
    throw orderValidationError(
      'Выберите клиента'
    );
  }

  if (!order_date) {
    throw orderValidationError(
      'Укажите дату заказа'
    );
  }

  if (!Array.isArray(items) || items.length === 0) {
    throw orderValidationError(
      'Добавьте хотя бы один товар'
    );
  }

  if (
    delivery_type === 'DELIVERY' &&
    !address_id &&
    (typeof address !== 'string' || !address.trim())
  ) {
    throw orderValidationError(
      'Укажите адрес доставки'
    );
  }
}

function validateOrderDateTime(orderDate, orderTime) {
  const date = orderDate ?? null;
  const time = orderTime ?? null;

  // Проверяем дату заказа

  if (date !== null) {
    if (
      typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      throw orderValidationError(
        'Некорректный формат даты заказа'
      );
    }

    const parsedDate = new Date(
      `${date}T00:00:00.000Z`
    );

    if (
      !Number.isFinite(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date ||
      date.startsWith('0000-')
    ) {
      throw orderValidationError(
        'Указана несуществующая дата'
      );
    }
  }

  // Проверяем время заказа

  if (time !== null) {
    if (
      typeof time !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)
    ) {
      throw orderValidationError(
        'Некорректное время заказа'
      );
    }

    if (date === null) {
      throw orderValidationError(
        'Сначала укажите дату заказа'
      );
    }
  }

  return {
    orderDate: date,
    orderTime: time
  };
}
function validateOrderItemQuantity(value) {
  if (
    !['number', 'string'].includes(typeof value) ||
    String(value).trim() === ''
  ) {
    throw orderValidationError(
      'Укажите количество товара'
    );
  }

  const quantity = Number(value);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw orderValidationError(
      'Количество товара должно быть больше нуля'
    );
  }

  if (quantity > 9999999999.99) {
    throw orderValidationError(
      'Превышено допустимое количество товара'
    );
  }

  if (Number(quantity.toFixed(2)) !== quantity) {
    throw orderValidationError(
      'Количество товара может содержать не более двух знаков после запятой'
    );
  }

  return quantity;
}

function calculateOrderTotals(
  items,
  discountType,
  discountValue
) {
  const MAX_AMOUNT = 9999999999.99;

  // 1. Рассчитываем стоимость товаров

  const subtotal = Number(
    items.reduce(
      (sum, item) =>
        sum + Number(item.price) * Number(item.quantity),
      0
    ).toFixed(2)
  );

  if (
    !Number.isFinite(subtotal) ||
    subtotal < 0 ||
    subtotal > MAX_AMOUNT
  ) {
    throw orderValidationError(
      'Некорректная стоимость заказа'
    );
  }

  // 2. Проверяем тип скидки

  const type = discountType ?? null;

  if (![null, 'PERCENT', 'FIXED'].includes(type)) {
    throw orderValidationError(
      'Недопустимый тип скидки'
    );
  }

  // 3. Если скидка отсутствует

  if (type === null) {
    return {
      subtotal,
      discountType: null,
      discountValue: null,
      total: subtotal
    };
  }

  // 4. Проверяем значение скидки

  if (
    !['number', 'string'].includes(typeof discountValue) ||
    String(discountValue).trim() === ''
  ) {
    throw orderValidationError(
      'Укажите размер скидки'
    );
  }

  const value = Number(discountValue);

  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > MAX_AMOUNT
  ) {
    throw orderValidationError(
      'Некорректное значение скидки'
    );
  }

  if (Number(value.toFixed(2)) !== value) {
    throw orderValidationError(
      'Скидка может содержать не более двух знаков после запятой'
    );
  }

  // 5. Рассчитываем итоговую стоимость

  let total = subtotal;

  if (type === 'PERCENT') {
    if (value > 100) {
      throw orderValidationError(
        'Скидка не может превышать 100%'
      );
    }

    total = subtotal - (subtotal * value) / 100;
  }

  if (type === 'FIXED') {
    if (value > subtotal) {
      throw orderValidationError(
        'Скидка не может превышать стоимость заказа'
      );
    }

    total = subtotal - value;
  }

  total = Number(total.toFixed(2));

  // 6. Возвращаем рассчитанные значения

  return {
    subtotal,
    discountType: type,
    discountValue: value,
    total
  };
}

async function prepareNewOrderItems(db, userId, items = []) {
  if (!Array.isArray(items)) {
    throw orderValidationError(
      'Некорректный список товаров'
    );
  }

  const preparedItems = [];

  for (const item of items) {
    // 1. Проверяем идентификатор товара

    if (
      !item ||
      typeof item.product_id !== 'string' ||
      !item.product_id.trim()
    ) {
      throw orderValidationError(
        'Не указан товар заказа'
      );
    }

    // 2. Проверяем количество

    const quantity = validateOrderItemQuantity(
      item.quantity
    );

    // 3. Получаем актуальные данные из каталога

    const productResult = await db.query(
      `
      SELECT
        id,
        name,
        price,
        unit,
        pieces_per_portion
      FROM products
      WHERE id = $1
        AND user_id = $2
        AND is_active = true
      FOR SHARE
      `,
      [item.product_id, userId]
    );

    if (productResult.rows.length === 0) {
      throw orderValidationError(
        'Один из выбранных товаров недоступен'
      );
    }

    const product = productResult.rows[0];

    // 4. Проверяем данные товара

    const price = Number(product.price);

    if (!Number.isFinite(price) || price <= 0) {
      throw orderValidationError(
        `Некорректная цена товара «${product.name}»`
      );
    }

    if (!['piece', 'portion'].includes(product.unit)) {
      throw orderValidationError(
        `Некорректная единица измерения товара «${product.name}»`
      );
    }

    const piecesPerPortion =
      product.unit === 'piece'
        ? 1
        : Number(product.pieces_per_portion);

    if (
      !Number.isInteger(piecesPerPortion) ||
      piecesPerPortion <= 0
    ) {
      throw orderValidationError(
        `Некорректный размер порции товара «${product.name}»`
      );
    }

    // 5. Формируем исторические данные товара

    preparedItems.push({
      product_id: product.id,
      name: product.name,
      quantity,
      price,
      unit: product.unit,
      pieces_per_portion: piecesPerPortion
    });
  }

  return preparedItems;
}

async function prepareRepeatedOrderItems(
  db,
  userId,
  orderId
) {
  // 1. Получаем товары первоначального заказа

  const originalItemsResult = await db.query(
    `
    SELECT *
    FROM order_items
    WHERE order_id = $1
    ORDER BY created_at ASC, id ASC
    `,
    [orderId]
  );

  const preparedItems = [];

  const warnings = {
    unavailable_products: [],
    price_changes: [],
    unit_changes: [],
    portion_changes: [],
    name_changes: []
  };

  // 2. Проверяем каждый товар

  for (const oldItem of originalItemsResult.rows) {
    const productResult = await db.query(
      `
      SELECT
        id,
        name,
        price,
        unit,
        pieces_per_portion,
        is_active
      FROM products
      WHERE id = $1
        AND user_id = $2
      FOR SHARE
      `,
      [oldItem.product_id, userId]
    );

    const product = productResult.rows[0];

    // 3. Исключаем недоступные товары

    if (!product || !product.is_active) {
      warnings.unavailable_products.push({
        product_id: oldItem.product_id,
        name: oldItem.name,
        quantity: Number(oldItem.quantity),
        reason: product
          ? 'ARCHIVED'
          : 'NOT_FOUND'
      });

      continue;
    }

    // 4. Получаем актуальные данные

    const [newItem] = await prepareNewOrderItems(
      db,
      userId,
      [
        {
          product_id: product.id,
          quantity: oldItem.quantity
        }
      ]
    );

    // 5. Проверяем изменение цены

    if (Number(oldItem.price) !== newItem.price) {
      warnings.price_changes.push({
        product_id: product.id,
        name: product.name,
        old_price: Number(oldItem.price),
        new_price: newItem.price
      });
    }

    // 6. Проверяем изменение единицы измерения

    if (oldItem.unit !== newItem.unit) {
      warnings.unit_changes.push({
        product_id: product.id,
        name: product.name,
        old_unit: oldItem.unit,
        new_unit: newItem.unit
      });
    }

    // 7. Проверяем изменение размера порции

    if (
      oldItem.unit === 'portion' &&
      newItem.unit === 'portion' &&
      Number(oldItem.pieces_per_portion) !==
        newItem.pieces_per_portion
    ) {
      warnings.portion_changes.push({
        product_id: product.id,
        name: product.name,
        old_pieces_per_portion: Number(
          oldItem.pieces_per_portion
        ),
        new_pieces_per_portion:
          newItem.pieces_per_portion
      });
    }

    // 8. Проверяем изменение названия

    if (oldItem.name !== newItem.name) {
      warnings.name_changes.push({
        product_id: product.id,
        old_name: oldItem.name,
        new_name: product.name
      });
    }

    preparedItems.push(newItem);
  }

  return {
    preparedItems,
    warnings
  };
}

async function prepareRepeatedOrderClient(
  db,
  userId,
  originalOrder
) {
  let clientId = null;

  const warnings = {
    client_unavailable: false,
    delivery_address_removed: false
  };

  // 1. Проверяем клиента первоначального заказа

  if (originalOrder.client_id) {
    const clientResult = await db.query(
      `
      SELECT id, is_active
      FROM clients
      WHERE id = $1
        AND user_id = $2
      FOR SHARE
      `,
      [originalOrder.client_id, userId]
    );

    const existingClient = clientResult.rows[0];

    if (existingClient && existingClient.is_active) {
      clientId = existingClient.id;
    } else {
      warnings.client_unavailable = true;
    }
  }

  // 2. Определяем способ получения

  const deliveryType = originalOrder.delivery_type;

  let deliveryAddress = null;

  // 3. Проверяем возможность переноса адреса

  if (
    deliveryType === 'DELIVERY' &&
    originalOrder.address
  ) {
    if (clientId) {
      deliveryAddress = originalOrder.address;
    } else {
      warnings.delivery_address_removed = true;
    }
  }

  return {
    clientId,
    deliveryType,
    deliveryAddress,
    warnings
  };
}

function prepareRepeatedOrderDiscount(
  originalOrder,
  preparedItems
) {
  const { subtotal } = calculateOrderTotals(
    preparedItems,
    null,
    null
  );

  let discountType =
    originalOrder.discount_type ?? null;

  let discountValue =
    discountType === null
      ? null
      : Number(originalOrder.discount_value);

  let discountWarning = null;

  // Проверяем фиксированную скидку

  if (
    discountType === 'FIXED' &&
    discountValue > subtotal
  ) {
    discountWarning = {
      code: 'DISCOUNT_REMOVED',
      message:
        'Первоначальная скидка превышает новую стоимость товаров и была сброшена',
      old_discount_type: discountType,
      old_discount_value: discountValue
    };

    discountType = null;
    discountValue = null;
  }

  const totals = calculateOrderTotals(
    preparedItems,
    discountType,
    discountValue
  );

  return {
    ...totals,
    discountWarning
  };
}

async function getOrderPaymentSummary(db, userId, orderId) {
  const result = await db.query(
    `
    SELECT
      COALESCE((
        SELECT SUM(p.amount)
        FROM payments p
        WHERE p.order_id = o.id
      ), 0) AS received_amount,

      COALESCE((
        SELECT SUM(-at.amount)
        FROM account_transactions at
        WHERE at.order_id = o.id
          AND at.user_id = o.user_id
          AND at.type = 'REFUND'
      ), 0) AS refunded_amount

    FROM orders o
    WHERE o.id = $1
      AND o.user_id = $2
    `,
    [orderId, userId]
  );

  if (result.rows.length === 0) {
    throw orderValidationError(
      'Заказ не найден'
    );
  }

  const receivedAmount = Number(
    result.rows[0].received_amount
  );

  const refundedAmount = Number(
    result.rows[0].refunded_amount
  );

  const netPaidAmount = Number(
    (receivedAmount - refundedAmount).toFixed(2)
  );

  return {
    receivedAmount,
    refundedAmount,
    netPaidAmount
  };
}
async function getAccountBalance(db, userId, accountId) {
  const result = await db.query(
    `
    SELECT
      a.id,
      a.name,
      a.is_active,

      COALESCE((
        SELECT SUM(p.amount)
        FROM payments p
        JOIN orders o ON o.id = p.order_id
        WHERE p.account_id = a.id
          AND o.user_id = a.user_id
      ), 0)

      +

      COALESCE((
        SELECT SUM(
          CASE
            WHEN at.type = 'TRANSFER'
              THEN -at.amount
            ELSE at.amount
          END
        )
        FROM account_transactions at
        WHERE at.account_id = a.id
          AND at.user_id = a.user_id
      ), 0)

      +

      COALESCE((
        SELECT SUM(at.amount)
        FROM account_transactions at
        WHERE at.related_account_id = a.id
          AND at.user_id = a.user_id
          AND at.type = 'TRANSFER'
      ), 0)

      AS balance

    FROM accounts a
    WHERE a.id = $1
      AND a.user_id = $2
    `,
    [accountId, userId]
  );

  if (result.rows.length === 0) {
    throw orderValidationError(
      'Счёт не найден'
    );
  }

  const account = result.rows[0];

  return {
    id: account.id,
    name: account.name,
    isActive: account.is_active,
    balance: Number(account.balance)
  };
}

async function validateRefundAccount(
  db,
  userId,
  accountId,
  refundAmount
) {
  if (
    typeof accountId !== 'string' ||
    !accountId.trim()
  ) {
    throw orderValidationError(
      'Выберите счёт для возврата'
    );
  }

  if (
    !Number.isFinite(refundAmount) ||
    refundAmount <= 0
  ) {
    throw orderValidationError(
      'Некорректная сумма возврата'
    );
  }

  // Блокируем счёт до завершения транзакции

  const accountResult = await db.query(
    `
    SELECT id
    FROM accounts
    WHERE id = $1
      AND user_id = $2
    FOR UPDATE
    `,
    [accountId, userId]
  );

  if (accountResult.rows.length === 0) {
    throw orderValidationError(
      'Счёт не найден'
    );
  }

  const account = await getAccountBalance(
    db,
    userId,
    accountId
  );

  if (!account.isActive) {
    throw orderValidationError(
      'Нельзя выполнить возврат с архивного счёта'
    );
  }

  if (account.balance < refundAmount) {
    throw orderValidationError(
      `Недостаточно средств на счёте «${account.name}». Доступно: ${account.balance} ₸`
    );
  }

  return account;
}

// Получение всех связанных с заказом задач

async function getLinkedOrderTasks(
  db,
  userId,
  orderId
) {
  const result = await db.query(
    `
    SELECT
      t.id,
      t.title,
      t.status,
      t.deadline,

      (
        SELECT COUNT(*)::int
        FROM task_orders linked
        WHERE linked.task_id = t.id
      ) AS linked_orders_count

    FROM tasks t

    JOIN task_orders current_link
      ON current_link.task_id = t.id

    WHERE current_link.order_id = $1
      AND t.user_id = $2

    ORDER BY
      t.deadline ASC NULLS LAST,
      t.created_at ASC,
      t.id ASC

    FOR UPDATE OF t
    `,
    [orderId, userId]
  );

  return result.rows.map((task) => ({
    ...task,
    is_shared: task.linked_orders_count > 1
  }));
}


// Расчёт суммы возврата при отмене

function calculateCancellationRefund(
  refundType,
  refundAmount,
  netPaidAmount
) {
  if (
    !Number.isFinite(netPaidAmount) ||
    netPaidAmount < 0
  ) {
    throw orderValidationError(
      'Некорректные данные об оплатах заказа'
    );
  }

  if (
    !['FULL', 'PARTIAL', 'NONE'].includes(refundType)
  ) {
    throw orderValidationError(
      'Выберите вариант возврата средств'
    );
  }

  // Отмена без возврата

  if (refundType === 'NONE') {
    return 0;
  }

  // Полный возврат

  if (refundType === 'FULL') {
    return netPaidAmount;
  }

  // Частичный возврат

  if (
    !['number', 'string'].includes(
      typeof refundAmount
    ) ||
    String(refundAmount).trim() === ''
  ) {
    throw orderValidationError(
      'Укажите сумму возврата'
    );
  }

  const amount = Number(refundAmount);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    Number(amount.toFixed(2)) !== amount
  ) {
    throw orderValidationError(
      'Некорректная сумма возврата'
    );
  }

  if (amount >= netPaidAmount) {
    throw orderValidationError(
      'Частичный возврат должен быть меньше доступной суммы. Для возврата всей суммы выберите полный возврат'
    );
  }

  return amount;
}

async function resolveOrderDelivery(
  db,
  userId,
  data,
  status = 'ACCEPTED'
) {
  const {
    client_id,
    delivery_type,
    address,
    address_id,
    address_label,
    save_address = true
  } = data;

  const deliveryType = delivery_type ?? null;
  const clientId = client_id || null;
  const isDraft = status === 'DRAFT';

  // 1. Проверяем способ получения заказа

  if (![null, 'PICKUP', 'DELIVERY'].includes(deliveryType)) {
    throw orderValidationError(
      'Недопустимый способ получения заказа'
    );
  }

  // 2. Проверяем принадлежность и активность клиента

  if (clientId) {
    const clientResult = await db.query(
      `
      SELECT id, is_active
      FROM clients
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [clientId, userId]
    );

    if (clientResult.rows.length === 0) {
      throw orderValidationError(
        'Клиент не найден'
      );
    }

    if (!clientResult.rows[0].is_active) {
      throw orderValidationError(
        'Клиент находится в архиве. Сначала восстановите его'
      );
    }
  }

  // 3. Если доставка не выбрана, адрес не нужен

  if (deliveryType !== 'DELIVERY') {
    return {
      deliveryType,
      deliveryAddress: null
    };
  }

  // 4. Используем ранее сохранённый адрес

  if (address_id) {
    if (!clientId) {
      throw orderValidationError(
        'Для выбора сохранённого адреса укажите клиента'
      );
    }

    const result = await db.query(
      `
      UPDATE client_addresses ca
      SET
        last_used_at = NOW(),
        updated_at = NOW()
      FROM clients c
      WHERE ca.id = $1
        AND ca.client_id = $2
        AND c.id = ca.client_id
        AND c.user_id = $3
      RETURNING ca.address
      `,
      [address_id, clientId, userId]
    );

    if (result.rows.length === 0) {
      throw orderValidationError(
        'Сохранённый адрес не найден'
      );
    }

    return {
      deliveryType,
      deliveryAddress: result.rows[0].address
    };
  }

  // 5. Проверяем новый адрес

  if (address != null && typeof address !== 'string') {
    throw orderValidationError(
      'Некорректный адрес доставки'
    );
  }

  if (!address?.trim()) {
    // Черновик может не содержать адрес доставки

    if (isDraft) {
      return {
        deliveryType,
        deliveryAddress: null
      };
    }

    throw orderValidationError(
      'Укажите адрес доставки'
    );
  }

  if (
    address_label != null &&
    typeof address_label !== 'string'
  ) {
    throw orderValidationError(
      'Некорректное название адреса'
    );
  }

  const deliveryAddress = address.trim();

  // 6. Сохраняем адрес в карточке клиента

  if (clientId && save_address === true) {
    await db.query(
      `
      INSERT INTO client_addresses (
        client_id,
        label,
        address,
        last_used_at
      )
      VALUES ($1, $2, $3, NOW())

      ON CONFLICT (
        client_id,
        LOWER(TRIM(address))
      )
      DO UPDATE SET
        last_used_at = NOW(),
        updated_at = NOW()
      `,
      [
        clientId,
        address_label?.trim() || null,
        deliveryAddress
      ]
    );
  }

  // 7. Возвращаем данные доставки

  return {
    deliveryType,
    deliveryAddress
  };
}

app.get('/orders', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  try {
    const result = await pool.query(
      `
      WITH order_finances AS (
        SELECT
          o.*,

          COALESCE((
            SELECT SUM(p.amount)
            FROM payments p
            WHERE p.order_id = o.id
          ), 0) AS received_amount,

          COALESCE((
            SELECT SUM(-at.amount)
            FROM account_transactions at
            WHERE at.order_id = o.id
              AND at.user_id = o.user_id
              AND at.type = 'REFUND'
          ), 0) AS refunded_amount

        FROM orders o
        WHERE o.user_id = $1
      ),

      order_balances AS (
        SELECT
          f.*,

          (
            f.received_amount -
            f.refunded_amount
          ) AS paid_amount

        FROM order_finances f
      )

      SELECT
        o.id,
        o.client_id,

        c.name AS client_name,
        c.phone AS client_phone,

        o.status,
        o.previous_status,

        o.subtotal,
        o.discount_type,
        o.discount_value,
        o.total,

        o.order_date,
        o.order_time,

        o.delivery_type,
        o.address,

        o.created_at,
        o.updated_at,
        o.completed_at,
        o.cancelled_at,

        -- Финансовые показатели

        o.received_amount,
        o.refunded_amount,
        o.paid_amount,

        -- Остаток к оплате

        CASE
          WHEN o.status IN (
            'DRAFT',
            'CANCELLED'
          )
          THEN 0

          ELSE GREATEST(
            o.total - o.paid_amount,
            0
          )
        END AS remaining_amount,

        -- Средства, оставшиеся после отмены

        CASE
          WHEN o.status = 'CANCELLED'
          THEN o.paid_amount
          ELSE 0
        END AS retained_amount,

        -- Статус оплаты

        CASE
          WHEN o.status = 'DRAFT'
          THEN 'NOT_APPLICABLE'

          WHEN o.status = 'CANCELLED'
          THEN 'NOT_APPLICABLE'

          WHEN o.paid_amount >= o.total
          THEN 'PAID'

          WHEN o.paid_amount > 0
          THEN 'PARTIALLY_PAID'

          ELSE 'UNPAID'
        END AS payment_status,

        -- Наличие задолженности

        CASE
          WHEN o.status IN (
            'ACCEPTED',
            'IN_PROGRESS',
            'AWAITING_PICKUP',
            'COMPLETED'
          )
          AND o.total > o.paid_amount
          THEN true

          ELSE false
        END AS has_debt,

        -- Просроченный заказ

        CASE
          WHEN o.status IN (
            'ACCEPTED',
            'IN_PROGRESS',
            'AWAITING_PICKUP'
          )
          AND o.order_date IS NOT NULL

          THEN
            CASE
              WHEN o.order_time IS NULL

              THEN o.order_date <
                (
                  NOW() AT TIME ZONE 'Asia/Almaty'
                )::date

              ELSE
                (o.order_date + o.order_time) <
                (
                  NOW() AT TIME ZONE 'Asia/Almaty'
                )
            END

          ELSE false
        END AS is_overdue,

        -- Исторические данные товаров

        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', oi.id,
                'product_id', oi.product_id,
                'name', oi.name,
                'quantity', oi.quantity,
                'price', oi.price,
                'unit', oi.unit,
                'pieces_per_portion',
                  oi.pieces_per_portion
              )

              ORDER BY
                oi.created_at ASC,
                oi.id ASC
            )

            FROM order_items oi
            WHERE oi.order_id = o.id
          ),
          '[]'::json
        ) AS items,

        -- Количество связанных задач

        (
          SELECT COUNT(*)::int

          FROM task_orders link

          JOIN tasks t
            ON t.id = link.task_id

          WHERE link.order_id = o.id
            AND t.user_id = o.user_id

        ) AS tasks_count,

        -- Количество незавершённых задач

        (
          SELECT COUNT(*)::int

          FROM task_orders link

          JOIN tasks t
            ON t.id = link.task_id

          WHERE link.order_id = o.id
            AND t.user_id = o.user_id
            AND t.status <> 'DONE'

        ) AS unfinished_tasks_count

      FROM order_balances o

      LEFT JOIN clients c
        ON c.id = o.client_id
        AND c.user_id = o.user_id

      ORDER BY
        o.order_date ASC NULLS LAST,
        o.order_time ASC NULLS LAST,
        o.created_at DESC,
        o.id ASC
      `,
      [userId]
    );

    return res.json(result.rows);

  } catch (error) {
    console.error(
      'Failed to get orders:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось загрузить заказы'
    });
  }
});

app.post('/orders', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  const {
    client_id,
    status = 'DRAFT',
    discount_type,
    discount_value,
    order_date,
    order_time,
    items = []
  } = req.body;

  let db;

  try {
  // 1. Проверяем допустимый статус нового заказа

  if (!['DRAFT', 'ACCEPTED'].includes(status)) {
    throw orderValidationError(
      'Новый заказ можно создать только как черновик или принятый заказ'
    );
  }

  // 2. Проверяем обязательные поля

  validateOrderRequiredFields(
    req.body,
    status
  );

    // 2. Проверяем дату и время

    const {
      orderDate,
      orderTime
    } = validateOrderDateTime(
      order_date,
      order_time
    );

    // 3. Начинаем транзакцию

    db = await pool.connect();

    await db.query('BEGIN');

    // 4. Блокируем строку пользователя

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    const idempotency = getIdempotencyOptions(req, 201);
    if (idempotency) {
      const replay = await findIdempotentResult(db, userId, idempotency);
      if (replay.found) {
        await db.query('COMMIT');
        return res.status(201).json(replay.body);
      }
    }

    // 5. Проверяем клиента и данные доставки

    const {
      deliveryType,
      deliveryAddress
    } = await resolveOrderDelivery(
      db,
      userId,
      req.body,
      status
    );

    // 6. Получаем актуальные данные товаров

    const preparedItems = await prepareNewOrderItems(
      db,
      userId,
      items
    );

    // 7. Рассчитываем стоимость заказа

    const {
      subtotal,
      discountType,
      discountValue,
      total
    } = calculateOrderTotals(
      preparedItems,
      discount_type,
      discount_value
    );

    // 8. Создаём заказ

    const orderResult = await db.query(
      `
      INSERT INTO orders (
        user_id,
        client_id,
        status,
        subtotal,
        discount_type,
        discount_value,
        total,
        order_date,
        order_time,
        delivery_type,
        address
      )
      VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10, $11
      )
      RETURNING *
      `,
      [
        userId,
        client_id || null,
        status,
        subtotal,
        discountType,
        discountValue,
        total,
        orderDate,
        orderTime,
        deliveryType,
        deliveryAddress
      ]
    );

    const order = orderResult.rows[0];

    // 9. Сохраняем исторические данные товаров

    const savedItems = [];

    for (const item of preparedItems) {
      const itemResult = await db.query(
        `
        INSERT INTO order_items (
          order_id,
          product_id,
          name,
          quantity,
          price,
          unit,
          pieces_per_portion
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7
        )
        RETURNING *
        `,
        [
          order.id,
          item.product_id,
          item.name,
          item.quantity,
          item.price,
          item.unit,
          item.pieces_per_portion
        ]
      );

      savedItems.push(itemResult.rows[0]);
    }

    // 10. Завершаем транзакцию

    const responseBody = {
      ...order,
      items: savedItems
    };
    if (idempotency) {
      await saveIdempotentResult(db, userId, idempotency, responseBody);
    }
    await db.query('COMMIT');
    return res.status(201).json(responseBody);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    if (error.status === 409) {
      return handleFinanceError(res, error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор клиента или товара'
      });
    }

    console.error('Failed to create order:', error);

    return res.status(500).json({
      message: 'Не удалось создать заказ'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});
app.post('/orders/:id/repeat', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 1. Блокируем строку пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    const idempotency = getIdempotencyOptions(req, 201);
    if (idempotency) {
      const replay = await findIdempotentResult(client, userId, idempotency);
      if (replay.found) {
        await client.query('COMMIT');
        return res.status(201).json(replay.body);
      }
    }

    // 2. Получаем первоначальный заказ

    const originalOrderResult = await client.query(
      `
      SELECT *
      FROM orders
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (originalOrderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Заказ не найден'
      });
    }

    const originalOrder = originalOrderResult.rows[0];

    // 3. Проверяем клиента и данные доставки

    const {
      clientId,
      deliveryType,
      deliveryAddress,
      warnings: clientWarnings
    } = await prepareRepeatedOrderClient(
      client,
      userId,
      originalOrder
    );

    // 4. Получаем актуальные данные товаров

    const {
      preparedItems,
      warnings: productWarnings
    } = await prepareRepeatedOrderItems(
      client,
      userId,
      id
    );

    // 5. Пересчитываем стоимость и скидку

    const {
      subtotal,
      discountType,
      discountValue,
      total,
      discountWarning
    } = prepareRepeatedOrderDiscount(
      originalOrder,
      preparedItems
    );

    // 6. Создаём новый черновик

    const newOrderResult = await client.query(
      `
      INSERT INTO orders (
        user_id,
        client_id,
        status,
        subtotal,
        discount_type,
        discount_value,
        total,
        order_date,
        order_time,
        delivery_type,
        address
      )
      VALUES (
        $1,
        $2,
        'DRAFT',
        $3,
        $4,
        $5,
        $6,
        NULL,
        NULL,
        $7,
        $8
      )
      RETURNING *
      `,
      [
        userId,
        clientId,
        subtotal,
        discountType,
        discountValue,
        total,
        deliveryType,
        deliveryAddress
      ]
    );

    const newOrder = newOrderResult.rows[0];

    // 7. Сохраняем товары нового заказа

    const savedItems = [];

    for (const item of preparedItems) {
      const itemResult = await client.query(
        `
        INSERT INTO order_items (
          order_id,
          product_id,
          name,
          quantity,
          price,
          unit,
          pieces_per_portion
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7
        )
        RETURNING *
        `,
        [
          newOrder.id,
          item.product_id,
          item.name,
          item.quantity,
          item.price,
          item.unit,
          item.pieces_per_portion
        ]
      );

      savedItems.push(itemResult.rows[0]);
    }

    // 8. Формируем предупреждения

    const warnings = {
      ...clientWarnings,
      ...productWarnings,
      discount_warning: discountWarning,
      empty_order: savedItems.length === 0
    };

    const hasWarnings =
      clientWarnings.client_unavailable ||
      clientWarnings.delivery_address_removed ||
      productWarnings.unavailable_products.length > 0 ||
      productWarnings.price_changes.length > 0 ||
      productWarnings.unit_changes.length > 0 ||
      productWarnings.portion_changes.length > 0 ||
      productWarnings.name_changes.length > 0 ||
      discountWarning !== null ||
      savedItems.length === 0;

    // 9. Завершаем транзакцию

    const responseBody = {
      ...newOrder,
      items: savedItems,
      has_warnings: hasWarnings,
      warnings
    };
    if (idempotency) {
      await saveIdempotentResult(client, userId, idempotency, responseBody);
    }
    await client.query('COMMIT');
    return res.status(201).json(responseBody);

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(console.error);
    }

    if (error.status === 409) {
      return handleFinanceError(res, error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа'
      });
    }

    if (error.code === '22003') {
      return res.status(400).json({
        message: 'Превышено допустимое числовое значение'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error('Failed to repeat order:', error);

    return res.status(500).json({
      message: 'Не удалось повторить заказ'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

app.patch('/orders/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;

  const {
  client_id,
  discount_type,
  discount_value,
  order_date,
  order_time,
  items,
  confirm_refund = false,
  refund_account_id,
  refund_amount,
} = req.body;

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

await client.query(
  'SELECT id FROM users WHERE id = $1 FOR UPDATE',
  [req.user.id]
);

// 1. Получаем существующий заказ

    const orderResult = await client.query(
  `
  SELECT
    *,
    order_date::text AS original_order_date,
    order_time::text AS original_order_time
  FROM orders
  WHERE id = $1
    AND user_id = $2
  FOR UPDATE
  `,
  [id, req.user.id]
);
    if (orderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Заказ не найден',
      });
    }

    const order = orderResult.rows[0];

    // 2. Проверяем возможность редактирования

    const editableStatuses = [
      'DRAFT',
      'ACCEPTED',
      'IN_PROGRESS',
      'AWAITING_PICKUP',
    ];

    if (!editableStatuses.includes(order.status)) {
      throw orderValidationError(
        'Завершённые и отменённые заказы нельзя редактировать'
      );
    }

    // 3. Проверяем обязательные поля заказа

// 3. Проверяем обязательные поля заказа

if (!Array.isArray(items)) {
  throw orderValidationError(
    'Необходимо передать список товаров заказа'
  );
}

validateOrderRequiredFields(
  req.body,
  order.status
);

// Проверяем дату и время

const {
  orderDate,
  orderTime
} = validateOrderDateTime(
  order_date,
  order_time
);

    // 4. Получаем первоначальные данные товаров

    const existingItemsResult = await client.query(
      `
      SELECT *
      FROM order_items
      WHERE order_id = $1
      `,
      [id]
    );

    const existingItems = new Map(
      existingItemsResult.rows.map((item) => [
        item.id,
        item,
      ])
    );

    const usedItemIds = new Set();
    const preparedItems = [];

    // 5. Подготавливаем обновлённый состав

    // 5. Подготавливаем обновлённый состав

for (const item of items) {
  if (!item || typeof item !== 'object') {
    throw orderValidationError(
      'Некорректный товар заказа'
    );
  }

  const quantity = validateOrderItemQuantity(
    item.quantity
  );

  if (item.id) {
    // Существующая позиция заказа

    const existingItem = existingItems.get(item.id);

    if (
      !existingItem ||
      usedItemIds.has(item.id)
    ) {
      throw orderValidationError(
        'Некорректный товар заказа'
      );
    }

    if (
      item.product_id !== undefined &&
      item.product_id !== existingItem.product_id
    ) {
      throw orderValidationError(
        'Нельзя заменить товар существующей позиции'
      );
    }

    usedItemIds.add(item.id);

    // Сохраняем исторические данные

    const price = Number(existingItem.price);

    const piecesPerPortion = Number(
      existingItem.pieces_per_portion
    );

    if (
      !Number.isFinite(price) ||
      price < 0 ||
      !['piece', 'portion'].includes(existingItem.unit) ||
      !Number.isInteger(piecesPerPortion) ||
      piecesPerPortion <= 0
    ) {
      throw orderValidationError(
        `Некорректные данные товара «${existingItem.name}»`
      );
    }

    preparedItems.push({
      id: existingItem.id,
      product_id: existingItem.product_id,
      name: existingItem.name,
      quantity,
      price,
      unit: existingItem.unit,
      pieces_per_portion: piecesPerPortion
    });

  } else {
    // Новая позиция заказа

    const [newItem] = await prepareNewOrderItems(
      client,
      req.user.id,
      [item]
    );

    preparedItems.push({
      id: null,
      ...newItem
    });
  }
}

    // 6. Пересчитываем стоимость заказа

const {
  subtotal,
  discountType,
  discountValue,
  total
} = calculateOrderTotals(
  preparedItems,
  discount_type,
  discount_value
);

    // 7. Проверяем существующие оплаты и возвраты

const {
  receivedAmount,
  refundedAmount,
  netPaidAmount
} = await getOrderPaymentSummary(
  client,
  req.user.id,
  id
);

const requiredRefund = Number(
  Math.max(netPaidAmount - total, 0).toFixed(2)
);

if (requiredRefund > 0) {
  // Проверяем подтверждение возврата

  if (
    confirm_refund !== true ||
    !['number', 'string'].includes(typeof refund_amount) ||
    Number(refund_amount) !== requiredRefund
  ) {
    await client.query('ROLLBACK');

    return res.status(409).json({
      code: 'ORDER_REFUND_REQUIRED',
      message: 'Необходимо подтвердить возврат средств',
      received_amount: receivedAmount,
      refunded_amount: refundedAmount,
      net_paid_amount: netPaidAmount,
      new_total: total,
      required_refund: requiredRefund
    });
  }

  // Проверяем выбранный счёт и его баланс

  await validateRefundAccount(
    client,
    req.user.id,
    refund_account_id,
    requiredRefund
  );

  // Сохраняем возврат как отдельную операцию

  await client.query(
    `
    INSERT INTO account_transactions (
      user_id,
      account_id,
      order_id,
      type,
      amount,
      reason,
      operation_date
    )
    VALUES (
      $1,
      $2,
      $3,
      'REFUND',
      $4,
      $5,
      NOW()
    )
    `,
    [
      req.user.id,
      refund_account_id,
      id,
      -requiredRefund,
      'Возврат в связи с уменьшением стоимости заказа'
    ]
  );

} else if (confirm_refund === true) {
  await client.query('ROLLBACK');

  return res.status(409).json({
    code: 'ORDER_REFUND_CHANGED',
    message: 'Сумма необходимого возврата изменилась. Проверьте данные заказа повторно',
    required_refund: 0
  });
}
    // 8. Проверяем способ получения и адрес

    const {
  deliveryType,
  deliveryAddress,
} = await resolveOrderDelivery(
  client,
  req.user.id,
  req.body,
  order.status
);

    // 9. Обновляем основную информацию заказа

    const updatedOrderResult = await client.query(
      `
      UPDATE orders
      SET
        client_id = $1,
        subtotal = $2,
        discount_type = $3,
        discount_value = $4,
        total = $5,
        order_date = $6,
        order_time = $7,
        delivery_type = $8,
        address = $9,
        updated_at = NOW()
      WHERE id = $10
        AND user_id = $11
      RETURNING *
      `,
      [
        client_id || null,
        subtotal,
        discountType,
        discountValue,
        total,
        order_date,
        order_time,
        deliveryType,
        deliveryAddress,
        id,
        req.user.id,
      ]
    );

    // 10. Удаляем только исключённые товары

    await client.query(
      `
      DELETE FROM order_items
      WHERE order_id = $1
        AND NOT (id = ANY($2::uuid[]))
      `,
      [
        id,
        [...usedItemIds],
      ]
    );

    // 11. Обновляем существующие и добавляем новые товары

    for (const item of preparedItems) {
      if (item.id) {
        await client.query(
          `
          UPDATE order_items
          SET quantity = $1
          WHERE id = $2
            AND order_id = $3
          `,
          [
            item.quantity,
            item.id,
            id,
          ]
        );

      } else {
        await client.query(
          `
          INSERT INTO order_items (
            order_id,
            product_id,
            name,
            quantity,
            price,
            unit,
            pieces_per_portion
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7
          )
          `,
          [
            id,
            item.product_id,
            item.name,
            item.quantity,
            item.price,
            item.unit,
            item.pieces_per_portion,
          ]
        );
      }
    }


   // 12. Получаем обновлённый состав заказа

const updatedItemsResult = await client.query(
  `
  SELECT *
  FROM order_items
  WHERE order_id = $1
  ORDER BY created_at ASC, id ASC
  `,
  [id]
);


// 13. Проверяем изменение даты и времени

const updatedScheduleResult = await client.query(
  `
  SELECT
    order_date::text AS order_date,
    order_time::text AS order_time
  FROM orders
  WHERE id = $1
    AND user_id = $2
  `,
  [id, req.user.id]
);

const updatedSchedule =
  updatedScheduleResult.rows[0];

const dateChanged =
  order.original_order_date !==
  updatedSchedule.order_date;

const timeChanged =
  order.original_order_time !==
  updatedSchedule.order_time;

const scheduleChanged =
  dateChanged || timeChanged;


// 14. Проверяем связанные задачи

let scheduleWarning = null;

if (scheduleChanged) {
  const linkedTasks = await getLinkedOrderTasks(
    client,
    req.user.id,
    id
  );

  const unfinishedTasks = linkedTasks.filter(
    (task) => task.status !== 'DONE'
  );

  const sharedTasks = unfinishedTasks.filter(
    (task) => task.is_shared
  );

  if (unfinishedTasks.length > 0) {
    scheduleWarning = {
      code: 'ORDER_SCHEDULE_CHANGED',

      message:
        'Дата или время заказа изменились. Проверьте сроки выполнения связанных задач',

      previous_order_date:
        order.original_order_date,

      previous_order_time:
        order.original_order_time,

      new_order_date:
        updatedSchedule.order_date,

      new_order_time:
        updatedSchedule.order_time,

      date_changed: dateChanged,

      time_changed: timeChanged,

      unfinished_tasks: unfinishedTasks,

      shared_tasks: sharedTasks,

      tasks_preserved: true,

      deadlines_changed_automatically: false
    };
  }
}


// 15. Завершаем транзакцию

await client.query('COMMIT');

return res.json({
  ...updatedOrderResult.rows[0],

  items: updatedItemsResult.rows,

  schedule_changed: scheduleChanged,

  date_changed: dateChanged,

  time_changed: timeChanged,

  has_schedule_warning:
    scheduleWarning !== null,

  schedule_warning: scheduleWarning
});

  } catch (error) {
  if (client) {
    await client.query('ROLLBACK').catch(console.error);
  }

  if (error.status === 400) {
    return res.status(400).json({
      message: error.message
    });
  }

  if (error.code === '22P02') {
    return res.status(400).json({
      message: 'Некорректный идентификатор заказа, клиента, товара или счёта'
    });
  }

  if (error.code === '22003') {
    return res.status(400).json({
      message: 'Превышено допустимое числовое значение'
    });
  }

  if (error.code === '23503') {
    return res.status(409).json({
      message: 'Связанные данные заказа изменились. Обновите информацию и повторите попытку'
    });
  }

  if (error.code === '23514') {
    return res.status(400).json({
      message: 'Данные заказа не соответствуют установленным требованиям'
    });
  }

  if (
    error.code === '40001' ||
    error.code === '40P01'
  ) {
    return res.status(409).json({
      code: 'CONCURRENT_UPDATE',
      message: 'Данные одновременно изменяются другой операцией. Повторите попытку'
    });
  }

  console.error('Failed to update order:', error);

  return res.status(500).json({
    message: 'Не удалось изменить заказ'
  });

} finally {
  if (client) {
    client.release();
  }
}
});

app.patch('/orders/:id/status', authMiddleware, async (req, res) => {
  const {
    status,
    confirm_unfinished_tasks = false,
    complete_unfinished_tasks = false
  } = req.body;

  const { id } = req.params;
  const userId = req.user.id;

  let client;

  try {
    // 1. Проверяем запрашиваемый статус

    if (!ORDER_STATUSES.includes(status)) {
      throw orderValidationError(
        'Недопустимый статус заказа'
      );
    }

    client = await pool.connect();

    await client.query('BEGIN');

    // 2. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 3. Получаем текущий заказ

    const orderResult = await client.query(
      `
      SELECT *
      FROM orders
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (orderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Заказ не найден'
      });
    }

    const order = orderResult.rows[0];

    // 4. Повторная установка текущего статуса

    if (order.status === status) {
      await client.query('COMMIT');

      return res.json(order);
    }

    // 5. Отмена обрабатывается отдельно

    if (status === 'CANCELLED') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_CANCELLATION_REQUIRED',
        message: 'Используйте отдельную операцию отмены заказа'
      });
    }

    // 6. Восстановление обрабатывается отдельно

    if (order.status === 'COMPLETED') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_RESTORE_REQUIRED',
        message: 'Для изменения завершённого заказа необходимо выполнить восстановление'
      });
    }

    // 7. Проверяем последовательность статусов

    validateOrderStatusTransition(
      order.status,
      status
    );

    // 8. Проверяем готовность черновика

    if (
      order.status === 'DRAFT' &&
      status === 'ACCEPTED'
    ) {
      await validateOrderBeforeAcceptance(
        client,
        userId,
        order
      );
    }

    let completedTasksCount = 0;
    let remainingTasks = [];

    // 9. Проверяем задачи при завершении заказа

    if (status === 'COMPLETED') {
      const unfinishedTasks =
        await getUnfinishedOrderTasks(
          client,
          userId,
          id
        );

      const independentTasks =
        unfinishedTasks.filter(
          (task) => !task.is_shared
        );

      const sharedTasks =
        unfinishedTasks.filter(
          (task) => task.is_shared
        );

      // Требуем подтверждение

      if (
        unfinishedTasks.length > 0 &&
        confirm_unfinished_tasks !== true
      ) {
        await client.query('ROLLBACK');

        return res.status(409).json({
          code: 'ORDER_HAS_UNFINISHED_TASKS',
          message: 'У заказа есть незавершённые задачи',

          unfinished_tasks: unfinishedTasks,

          independent_tasks: independentTasks,

          shared_tasks: sharedTasks,

          can_complete_independent_tasks:
            independentTasks.length > 0
        });
      }

      // 10. Завершаем только индивидуальные задачи,
      // если пользователь выбрал этот вариант

      if (
        confirm_unfinished_tasks === true &&
        complete_unfinished_tasks === true &&
        independentTasks.length > 0
      ) {
        const taskIds = independentTasks.map(
          (task) => task.id
        );

        const completedTasksResult =
          await client.query(
            `
            UPDATE tasks t
            SET
              status = 'DONE',
              updated_at = NOW()
            WHERE t.user_id = $1
              AND t.id = ANY($2::uuid[])
              AND t.status <> 'DONE'
              AND EXISTS (
                SELECT 1
                FROM task_orders own_link
                WHERE own_link.task_id = t.id
                  AND own_link.order_id = $3
              )
              AND NOT EXISTS (
                SELECT 1
                FROM task_orders other_link
                WHERE other_link.task_id = t.id
                  AND other_link.order_id <> $3
              )
            RETURNING t.id
            `,
            [userId, taskIds, id]
          );

        completedTasksCount =
          completedTasksResult.rows.length;
      }

      // Общие задачи не завершаются автоматически

      remainingTasks =
        await getUnfinishedOrderTasks(
          client,
          userId,
          id
        );
    }

    // 11. Обновляем статус заказа

    const updatedOrderResult =
      await client.query(
        `
        UPDATE orders
        SET
          previous_status = status,

          status = $1,

          completed_at = CASE
            WHEN $1 = 'COMPLETED'
              THEN NOW()
            ELSE completed_at
          END,

          updated_at = NOW()

        WHERE id = $2
          AND user_id = $3

        RETURNING *
        `,
        [status, id, userId]
      );

    // 12. Получаем информацию об оплатах

    const {
      receivedAmount,
      refundedAmount,
      netPaidAmount
    } = await getOrderPaymentSummary(
      client,
      userId,
      id
    );

    const updatedOrder =
      updatedOrderResult.rows[0];

    const remainingAmount = Number(
      Math.max(
        Number(updatedOrder.total) - netPaidAmount,
        0
      ).toFixed(2)
    );

    // 13. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      ...updatedOrder,

      received_amount: receivedAmount,
      refunded_amount: refundedAmount,
      paid_amount: netPaidAmount,
      remaining_amount: remainingAmount,

      completed_tasks_count: completedTasksCount,
      unfinished_tasks: remainingTasks
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа'
      });
    }

    if (error.code === '23514') {
      return res.status(400).json({
        message: 'Заказ не соответствует требованиям выбранного статуса'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to update order status:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось изменить статус заказа'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// Восстановление завершённого заказа

app.patch('/orders/:id/restore', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { confirm = false } = req.body;
  const userId = req.user.id;

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 1. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 2. Получаем завершённый заказ

    const orderResult = await client.query(
      `
      SELECT *
      FROM orders
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (orderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Заказ не найден'
      });
    }

    const order = orderResult.rows[0];

    // 3. Проверяем текущий статус

    if (order.status !== 'COMPLETED') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_NOT_COMPLETED',
        message: 'Восстановить можно только завершённый заказ'
      });
    }

    // 4. Определяем статус восстановления

    const restoredStatus =
      ACTIVE_ORDER_STATUSES.includes(
        order.previous_status
      )
        ? order.previous_status
        : 'AWAITING_PICKUP';

    // 5. Проверяем клиента

    if (!order.client_id) {
      throw orderValidationError(
        'У заказа отсутствует клиент'
      );
    }

    const clientResult = await client.query(
      `
      SELECT id, name, is_active
      FROM clients
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [order.client_id, userId]
    );

    if (clientResult.rows.length === 0) {
      throw orderValidationError(
        'Клиент заказа не найден'
      );
    }

    const orderClient = clientResult.rows[0];

    // Архивного клиента необходимо восстановить отдельно

    if (!orderClient.is_active) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_CLIENT_ARCHIVED',
        message: 'Сначала восстановите клиента из архива',
        client_id: orderClient.id,
        client_name: orderClient.name
      });
    }

    // 6. Проверяем готовность заказа

    await validateOrderBeforeAcceptance(
      client,
      userId,
      order
    );

    // 7. Получаем информацию об оплатах

    const {
      receivedAmount,
      refundedAmount,
      netPaidAmount
    } = await getOrderPaymentSummary(
      client,
      userId,
      id
    );

    const remainingAmount = Number(
      Math.max(
        Number(order.total) - netPaidAmount,
        0
      ).toFixed(2)
    );

    // 8. Получаем информацию о связанных задачах

    const tasksResult = await client.query(
      `
      SELECT
        t.id,
        t.title,
        t.status,
        t.deadline
      FROM tasks t
      JOIN task_orders link
        ON link.task_id = t.id
      WHERE link.order_id = $1
        AND t.user_id = $2
      ORDER BY
        t.deadline ASC NULLS LAST,
        t.created_at ASC,
        t.id ASC
      `,
      [id, userId]
    );

    // 9. Запрашиваем подтверждение восстановления

    if (confirm !== true) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_RESTORE_CONFIRMATION_REQUIRED',

        message: 'Подтвердите восстановление заказа',

        order_id: order.id,
        current_status: order.status,
        restored_status: restoredStatus,

        client_name: orderClient.name,

        total: Number(order.total),
        received_amount: receivedAmount,
        refunded_amount: refundedAmount,
        paid_amount: netPaidAmount,
        remaining_amount: remainingAmount,

        tasks: tasksResult.rows,

        payments_preserved: true,
        tasks_preserved: true
      });
    }

    // 10. Восстанавливаем заказ

    const restoredOrderResult = await client.query(
      `
      UPDATE orders
      SET
        status = $1,
        previous_status = status,
        completed_at = NULL,
        updated_at = NOW()
      WHERE id = $2
        AND user_id = $3
      RETURNING *
      `,
      [restoredStatus, id, userId]
    );

    const restoredOrder =
      restoredOrderResult.rows[0];

    // 11. Получаем товары восстановленного заказа

    const itemsResult = await client.query(
      `
      SELECT *
      FROM order_items
      WHERE order_id = $1
      ORDER BY created_at ASC, id ASC
      `,
      [id]
    );

    // 12. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      ...restoredOrder,

      items: itemsResult.rows,

      received_amount: receivedAmount,
      refunded_amount: refundedAmount,
      paid_amount: netPaidAmount,
      remaining_amount: remainingAmount,

      tasks: tasksResult.rows,

      message: 'Заказ успешно восстановлен'
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа'
      });
    }

    if (error.code === '23514') {
      return res.status(400).json({
        message: 'Заказ не соответствует требованиям восстановления'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to restore order:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось восстановить заказ'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// Отмена заказа с возможностью возврата средств

app.patch('/orders/:id/cancel', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const {
    confirm = false,
    refund_type,
    refund_amount,
    refund_account_id,
    expected_net_paid_amount,
    expected_updated_at
  } = req.body;

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 1. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 2. Получаем заказ

    const orderResult = await client.query(
      `
      SELECT
        *,
        updated_at::text AS version
      FROM orders
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (orderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Заказ не найден'
      });
    }

    const order = orderResult.rows[0];

    // 3. Проверяем текущий статус

    if (order.status === 'CANCELLED') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_ALREADY_CANCELLED',
        message: 'Заказ уже отменён'
      });
    }

    if (order.status === 'DRAFT') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_IS_DRAFT',
        message: 'Черновик можно удалить без отмены'
      });
    }

    if (order.status === 'COMPLETED') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_RESTORE_REQUIRED',
        message: 'Сначала восстановите завершённый заказ'
      });
    }

    if (
      !ACTIVE_ORDER_STATUSES.includes(order.status)
    ) {
      throw orderValidationError(
        'Заказ нельзя отменить в текущем статусе'
      );
    }

    // 4. Получаем данные об оплатах

    const {
      receivedAmount,
      refundedAmount,
      netPaidAmount
    } = await getOrderPaymentSummary(
      client,
      userId,
      id
    );

    if (
      !Number.isFinite(netPaidAmount) ||
      netPaidAmount < 0
    ) {
      throw orderValidationError(
        'Некорректные данные об оплатах заказа'
      );
    }

    // 5. Получаем связанные задачи

    const linkedTasks = await getLinkedOrderTasks(
      client,
      userId,
      id
    );

    const unfinishedTasks = linkedTasks.filter(
      (task) => task.status !== 'DONE'
    );

    const sharedTasks = linkedTasks.filter(
      (task) => task.is_shared
    );

    // 6. Формируем предварительную информацию

    const cancellationPreview = {
      order_id: order.id,
      current_status: order.status,
      order_total: Number(order.total),

      received_amount: receivedAmount,
      refunded_amount: refundedAmount,
      net_paid_amount: netPaidAmount,

      max_refund_amount: netPaidAmount,

      available_refund_types:
        netPaidAmount > 0
          ? ['FULL', 'PARTIAL', 'NONE']
          : ['NONE'],

      expected_net_paid_amount: netPaidAmount,
      expected_updated_at: order.version,

      linked_tasks: linkedTasks,
      unfinished_tasks: unfinishedTasks,
      shared_tasks: sharedTasks,

      tasks_preserved: true
    };

    // 7. Запрашиваем подтверждение отмены

    if (confirm !== true) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_CANCEL_CONFIRMATION_REQUIRED',
        message: 'Подтвердите отмену заказа',
        ...cancellationPreview
      });
    }

    // 8. Проверяем актуальность подтверждения

    if (
      !['number', 'string'].includes(
        typeof expected_net_paid_amount
      ) ||
      String(expected_net_paid_amount).trim() === '' ||
      Number(expected_net_paid_amount) !==
        netPaidAmount ||
      expected_updated_at !== order.version
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_CANCELLATION_CHANGED',
        message: 'Данные заказа изменились. Проверьте условия отмены повторно',
        ...cancellationPreview
      });
    }

    // 9. Определяем вариант возврата

    const refundType =
      refund_type ??
      (netPaidAmount === 0 ? 'NONE' : null);

    const actualRefundAmount =
      calculateCancellationRefund(
        refundType,
        refund_amount,
        netPaidAmount
      );

    // 10. Выполняем возврат при необходимости

    let refundTransaction = null;

    if (actualRefundAmount > 0) {
      await validateRefundAccount(
        client,
        userId,
        refund_account_id,
        actualRefundAmount
      );

      const refundResult = await client.query(
        `
        INSERT INTO account_transactions (
          user_id,
          account_id,
          order_id,
          type,
          amount,
          reason,
          operation_date
        )
        VALUES (
          $1,
          $2,
          $3,
          'REFUND',
          $4,
          $5,
          NOW()
        )
        RETURNING *
        `,
        [
          userId,
          refund_account_id,
          id,
          -actualRefundAmount,
          'Возврат средств при отмене заказа'
        ]
      );

      refundTransaction = refundResult.rows[0];
    }

    // 11. Изменяем статус заказа

    const cancelledOrderResult =
      await client.query(
        `
        UPDATE orders
        SET
          previous_status = status,
          status = 'CANCELLED',
          cancelled_at = NOW(),
          updated_at = NOW()
        WHERE id = $1
          AND user_id = $2
        RETURNING *
        `,
        [id, userId]
      );

    const cancelledOrder =
      cancelledOrderResult.rows[0];

    // 12. Пересчитываем финансовые показатели

    const totalRefundedAmount = Number(
      (
        refundedAmount +
        actualRefundAmount
      ).toFixed(2)
    );

    const retainedAmount = Number(
      (
        netPaidAmount -
        actualRefundAmount
      ).toFixed(2)
    );

    // 13. Получаем товары отменённого заказа

    const itemsResult = await client.query(
      `
      SELECT *
      FROM order_items
      WHERE order_id = $1
      ORDER BY created_at ASC, id ASC
      `,
      [id]
    );

    // 14. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      ...cancelledOrder,

      items: itemsResult.rows,

      refund_type: refundType,

      received_amount: receivedAmount,

      refunded_amount: totalRefundedAmount,

      current_refund_amount: actualRefundAmount,

      paid_amount: retainedAmount,

      retained_amount: retainedAmount,

      remaining_amount: 0,

      refund_transaction: refundTransaction,

      linked_tasks: linkedTasks,

      unfinished_tasks: unfinishedTasks,

      shared_tasks: sharedTasks,

      tasks_preserved: true,

      message: 'Заказ успешно отменён'
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа или счёта'
      });
    }

    if (error.code === '22003') {
      return res.status(400).json({
        message: 'Превышено допустимое числовое значение'
      });
    }

    if (
      error.code === '23503' ||
      error.code === '23514'
    ) {
      return res.status(409).json({
        message: 'Не удалось отменить заказ из-за ограничений связанных данных'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to cancel order:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось отменить заказ'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// Безопасное удаление черновика

app.delete('/orders/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const {
    confirm = false,
    expected_updated_at,
    expected_task_ids
  } = req.body ?? {};

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 1. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 2. Получаем заказ

    const orderResult = await client.query(
      `
      SELECT
        *,
        updated_at::text AS version
      FROM orders
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (orderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Заказ не найден'
      });
    }

    const order = orderResult.rows[0];

    // 3. Разрешаем удаление только черновиков

    if (order.status !== 'DRAFT') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_DELETE_FORBIDDEN',
        message: 'Удалить можно только черновик заказа',
        current_status: order.status
      });
    }

    // 4. Проверяем наличие финансовой истории

    const financeResult = await client.query(
      `
      SELECT
        EXISTS (
          SELECT 1
          FROM payments
          WHERE order_id = $1
        ) AS has_payments,

        EXISTS (
          SELECT 1
          FROM account_transactions
          WHERE order_id = $1
        ) AS has_transactions,

        EXISTS (
          SELECT 1
          FROM payment_history
          WHERE order_id = $1
        ) AS has_payment_history
      `,
      [id]
    );

    const finance = financeResult.rows[0];

    if (
      finance.has_payments ||
      finance.has_transactions ||
      finance.has_payment_history
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_HAS_FINANCIAL_HISTORY',
        message: 'Нельзя удалить заказ, имеющий финансовую историю'
      });
    }

    // 5. Получаем связанные задачи

    const linkedTasks = await getLinkedOrderTasks(
      client,
      userId,
      id
    );

    const taskIds = linkedTasks
      .map((task) => task.id)
      .sort();

    // 6. Получаем количество позиций заказа

    const itemsResult = await client.query(
      `
      SELECT COUNT(*)::int AS items_count
      FROM order_items
      WHERE order_id = $1
      `,
      [id]
    );

    const itemsCount =
      itemsResult.rows[0].items_count;

    // 7. Формируем предварительную информацию

    const deletionPreview = {
      order_id: order.id,
      status: order.status,
      total: Number(order.total),

      items_count: itemsCount,

      linked_tasks: linkedTasks,
      linked_tasks_count: linkedTasks.length,

      tasks_preserved: true,

      expected_updated_at: order.version,
      expected_task_ids: taskIds
    };

    // 8. Запрашиваем подтверждение удаления

    if (confirm !== true) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_DELETE_CONFIRMATION_REQUIRED',
        message: 'Подтвердите окончательное удаление черновика',
        ...deletionPreview
      });
    }

    // 9. Проверяем актуальность подтверждения

    const tasksUnchanged =
      Array.isArray(expected_task_ids) &&
      expected_task_ids.every(
        (taskId) => typeof taskId === 'string'
      ) &&
      JSON.stringify(
        [...expected_task_ids].sort()
      ) === JSON.stringify(taskIds);

    if (
      expected_updated_at !== order.version ||
      !tasksUnchanged
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_DELETE_CHANGED',
        message: 'Данные черновика изменились. Подтвердите удаление повторно',
        ...deletionPreview
      });
    }

    // 10. Удаляем связи с задачами.
    // Сами задачи остаются в базе данных.

    await client.query(
      `
      DELETE FROM task_orders
      WHERE order_id = $1
      `,
      [id]
    );

    // 11. Удаляем позиции черновика.
    // Каталог товаров не затрагивается.

    await client.query(
      `
      DELETE FROM order_items
      WHERE order_id = $1
      `,
      [id]
    );

    // 12. Удаляем сам черновик

    const deletedOrderResult = await client.query(
      `
      DELETE FROM orders
      WHERE id = $1
        AND user_id = $2
        AND status = 'DRAFT'
      RETURNING id
      `,
      [id, userId]
    );

    if (deletedOrderResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'ORDER_DELETE_CHANGED',
        message: 'Не удалось удалить черновик. Обновите данные'
      });
    }

    // 13. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      message: 'Черновик успешно удалён',

      deleted_order_id: id,
      deleted_items_count: itemsCount,
      removed_task_links_count: linkedTasks.length,

      preserved_tasks: linkedTasks
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа'
      });
    }

    if (error.code === '23503') {
      return res.status(409).json({
        code: 'ORDER_HAS_RELATED_DATA',
        message: 'Нельзя удалить черновик из-за связанных данных'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to delete draft order:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось удалить черновик'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});
// ==========================================
// FINANCIAL ANALYTICS
// ==========================================

function validateAnalyticsPeriod(startDate, endDate) {
  if (
    typeof startDate !== 'string' ||
    typeof endDate !== 'string'
  ) {
    throw financeError(
      'Укажите период аналитики'
    );
  }

  validateOrderDateTime(startDate, null);
  validateOrderDateTime(endDate, null);

  if (startDate > endDate) {
    throw financeError(
      'Начальная дата не может быть позже конечной'
    );
  }
}


app.get('/analytics/financial', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  const {
    start_date,
    end_date
  } = req.query;

  let db;

  try {
    validateAnalyticsPeriod(
      start_date,
      end_date
    );

    db = await pool.connect();

    await db.query(
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'
    );

    const params = [
      userId,
      start_date,
      end_date
    ];

    // Единый источник финансовых поступлений

    const financialCTE = `
      WITH financial_events AS (

        SELECT
          p.id,

          p.order_id,

          p.account_id,

          p.amount,

          'PAYMENT'::text AS type,

          (
            p.payment_date
            AT TIME ZONE 'Asia/Almaty'
          )::date AS operation_day

        FROM payments p

        JOIN orders o
          ON o.id = p.order_id

        WHERE o.user_id = $1

        UNION ALL

        SELECT
          at.id,

          at.order_id,

          at.account_id,

          at.amount,

          at.type,

          (
            at.operation_date
            AT TIME ZONE 'Asia/Almaty'
          )::date AS operation_day

        FROM account_transactions at

        WHERE at.user_id = $1
          AND at.type = 'REFUND'
      )
    `;


    // 1. Основные финансовые показатели

    const summaryResult = await db.query(
      `
      ${financialCTE}

      SELECT
        COALESCE(
          SUM(amount) FILTER (
            WHERE type = 'PAYMENT'
          ),
          0
        )::float AS received_amount,

        COALESCE(
          SUM(-amount) FILTER (
            WHERE type = 'REFUND'
          ),
          0
        )::float AS refunded_amount,

        COALESCE(
          SUM(amount),
          0
        )::float AS total_income,

        COUNT(*) FILTER (
          WHERE type = 'PAYMENT'
        )::int AS payments_count,

        COUNT(*) FILTER (
          WHERE type = 'REFUND'
        )::int AS refunds_count,

        COUNT(DISTINCT order_id) FILTER (
          WHERE type = 'PAYMENT'
        )::int AS paid_orders_count,

        ROUND(
          COALESCE(SUM(amount), 0)
          / ($3::date - $2::date + 1),
          2
        )::float AS average_daily_income

      FROM financial_events

      WHERE operation_day
        BETWEEN $2::date AND $3::date
      `,
      params
    );


    // 2. Предыдущий аналогичный период

    const previousResult = await db.query(
      `
      ${financialCTE}

      SELECT
        COALESCE(
          SUM(amount) FILTER (
            WHERE type = 'PAYMENT'
          ),
          0
        )::float AS received_amount,

        COALESCE(
          SUM(-amount) FILTER (
            WHERE type = 'REFUND'
          ),
          0
        )::float AS refunded_amount,

        COALESCE(
          SUM(amount),
          0
        )::float AS total_income,

        COUNT(*) FILTER (
          WHERE type = 'PAYMENT'
        )::int AS payments_count,

        COUNT(*) FILTER (
          WHERE type = 'REFUND'
        )::int AS refunds_count,

        ROUND(
          COALESCE(SUM(amount), 0)
          / ($3::date - $2::date + 1),
          2
        )::float AS average_daily_income

      FROM financial_events

      WHERE operation_day BETWEEN

        (
          $2::date -
          ($3::date - $2::date + 1)
        )

        AND ($2::date - 1)
      `,
      params
    );


    // 3. Динамика поступлений и возвратов

    const dynamicsResult = await db.query(
      `
      ${financialCTE},

      daily AS (
        SELECT
          operation_day,

          SUM(amount) FILTER (
            WHERE type = 'PAYMENT'
          ) AS received_amount,

          SUM(-amount) FILTER (
            WHERE type = 'REFUND'
          ) AS refunded_amount,

          SUM(amount) AS total_income,

          COUNT(*) FILTER (
            WHERE type = 'PAYMENT'
          )::int AS payments_count,

          COUNT(*) FILTER (
            WHERE type = 'REFUND'
          )::int AS refunds_count

        FROM financial_events

        WHERE operation_day
          BETWEEN $2::date AND $3::date

        GROUP BY operation_day
      )

      SELECT
        TO_CHAR(
          d.day,
          'YYYY-MM-DD'
        ) AS date,

        COALESCE(
          f.received_amount,
          0
        )::float AS received_amount,

        COALESCE(
          f.refunded_amount,
          0
        )::float AS refunded_amount,

        COALESCE(
          f.total_income,
          0
        )::float AS total_income,

        COALESCE(
          f.payments_count,
          0
        ) AS payments_count,

        COALESCE(
          f.refunds_count,
          0
        ) AS refunds_count

      FROM generate_series(
        $2::date,
        $3::date,
        INTERVAL '1 day'
      ) AS d(day)

      LEFT JOIN daily f
        ON f.operation_day = d.day::date

      ORDER BY d.day ASC
      `,
      params
    );


    // 4. Распределение финансов по счетам

    const accountsResult = await db.query(
      `
      ${financialCTE}

      SELECT
        a.id AS account_id,

        a.name,

        a.type,

        a.is_active,

        COALESCE(
          SUM(f.amount) FILTER (
            WHERE f.type = 'PAYMENT'
          ),
          0
        )::float AS received_amount,

        COALESCE(
          SUM(-f.amount) FILTER (
            WHERE f.type = 'REFUND'
          ),
          0
        )::float AS refunded_amount,

        COALESCE(
          SUM(f.amount),
          0
        )::float AS total_income,

        COUNT(*) FILTER (
          WHERE f.type = 'PAYMENT'
        )::int AS payments_count,

        COUNT(*) FILTER (
          WHERE f.type = 'REFUND'
        )::int AS refunds_count

      FROM financial_events f

      JOIN accounts a
        ON a.id = f.account_id
        AND a.user_id = $1

      WHERE f.operation_day
        BETWEEN $2::date AND $3::date

      GROUP BY
        a.id,
        a.name,
        a.type,
        a.is_active

      ORDER BY
        received_amount DESC,
        a.name ASC
      `,
      params
    );


    // 5. Текущая задолженность по всем заказам

    const outstandingResult = await db.query(
      `
      WITH balances AS (
        SELECT
          o.id,

          o.status,

          o.total,

          GREATEST(
            o.total

            - COALESCE(
              (
                SELECT SUM(p.amount)

                FROM payments p

                WHERE p.order_id = o.id
              ),
              0
            )

            + COALESCE(
              (
                SELECT SUM(-at.amount)

                FROM account_transactions at

                WHERE at.order_id = o.id
                  AND at.user_id = o.user_id
                  AND at.type = 'REFUND'
              ),
              0
            ),

            0

          ) AS remaining_amount

        FROM orders o

        WHERE o.user_id = $1

          AND o.status IN (
            'ACCEPTED',
            'IN_PROGRESS',
            'AWAITING_PICKUP',
            'COMPLETED'
          )
      )

      SELECT
        COALESCE(
          SUM(remaining_amount),
          0
        )::float AS total_outstanding,

        COUNT(*) FILTER (
          WHERE remaining_amount > 0
        )::int AS unpaid_orders_count,

        COALESCE(
          SUM(remaining_amount) FILTER (
            WHERE status = 'COMPLETED'
          ),
          0
        )::float AS completed_orders_debt,

        COALESCE(
          SUM(remaining_amount) FILTER (
            WHERE status <> 'COMPLETED'
          ),
          0
        )::float AS active_orders_outstanding,

        COUNT(*) FILTER (
          WHERE status = 'COMPLETED'
            AND remaining_amount > 0
        )::int AS completed_debt_orders_count

      FROM balances
      `,
      [userId]
    );


    // 6. Самый доходный день

    const bestDayResult = await db.query(
      `
      ${financialCTE}

      SELECT
        TO_CHAR(
          operation_day,
          'YYYY-MM-DD'
        ) AS date,

        SUM(amount)::float AS total_income

      FROM financial_events

      WHERE operation_day
        BETWEEN $2::date AND $3::date

      GROUP BY operation_day

      HAVING SUM(amount) > 0

      ORDER BY
        total_income DESC,
        date ASC

      LIMIT 1
      `,
      params
    );


    // 7. Самый доходный месяц

    const bestMonthResult = await db.query(
      `
      ${financialCTE}

      SELECT
        TO_CHAR(
          operation_day,
          'YYYY-MM'
        ) AS month,

        SUM(amount)::float AS total_income

      FROM financial_events

      WHERE operation_day
        BETWEEN $2::date AND $3::date

      GROUP BY
        TO_CHAR(
          operation_day,
          'YYYY-MM'
        )

      HAVING SUM(amount) > 0

      ORDER BY
        total_income DESC,
        month ASC

      LIMIT 1
      `,
      params
    );


        // 8. Ожидаемые поступления текущего месяца

    const expectedMonthlyResult = await db.query(
      `
      ${financialCTE},

      local_date AS (
        SELECT
          (NOW() AT TIME ZONE 'Asia/Almaty')::date AS today
      ),

      month_info AS (
        SELECT
          today,

          DATE_TRUNC(
            'month',
            today
          )::date AS month_start,

          (
            DATE_TRUNC('month', today)
            + INTERVAL '1 month'
            - INTERVAL '1 day'
          )::date AS month_end

        FROM local_date
      ),

      month_income AS (
        SELECT
          COALESCE(
            SUM(f.amount) FILTER (
              WHERE f.type = 'PAYMENT'
            ),
            0
          ) AS received_amount,

          COALESCE(
            SUM(-f.amount) FILTER (
              WHERE f.type = 'REFUND'
            ),
            0
          ) AS refunded_amount,

          COALESCE(
            SUM(f.amount),
            0
          ) AS net_income

        FROM financial_events f

        CROSS JOIN month_info m

        WHERE f.operation_day
          BETWEEN m.month_start AND m.today
      ),

      order_finances AS (
        SELECT
          order_id,
          SUM(amount) AS net_paid

        FROM financial_events

        GROUP BY order_id
      ),

      order_balances AS (
        SELECT
          o.id,

          o.status,

          o.order_date::date AS order_day,

          GREATEST(
            o.total - COALESCE(f.net_paid, 0),
            0
          ) AS remaining_amount

        FROM orders o

        LEFT JOIN order_finances f
          ON f.order_id = o.id

        WHERE o.user_id = $1

          AND o.status IN (
            'ACCEPTED',
            'IN_PROGRESS',
            'AWAITING_PICKUP',
            'COMPLETED'
          )
      ),

      expected AS (
        SELECT
          COALESCE(
            SUM(b.remaining_amount) FILTER (
              WHERE b.order_day
                BETWEEN m.month_start AND m.month_end
            ),
            0
          ) AS expected_amount,

          COUNT(*) FILTER (
            WHERE b.order_day
              BETWEEN m.month_start AND m.month_end
              AND b.remaining_amount > 0
          )::int AS expected_orders_count,

          COALESCE(
            SUM(b.remaining_amount) FILTER (
              WHERE b.order_day < m.month_start
            ),
            0
          ) AS previous_months_debt,

          COUNT(*) FILTER (
            WHERE b.order_day < m.month_start
              AND b.remaining_amount > 0
          )::int AS previous_months_debt_count,

          COALESCE(
            SUM(b.remaining_amount) FILTER (
              WHERE b.order_day > m.month_end
            ),
            0
          ) AS future_months_outstanding,

          COALESCE(
            SUM(b.remaining_amount) FILTER (
              WHERE b.order_day IS NULL
            ),
            0
          ) AS undated_outstanding

        FROM order_balances b

        CROSS JOIN month_info m
      )

      SELECT
        TO_CHAR(
          m.month_start,
          'YYYY-MM'
        ) AS month,

        TO_CHAR(
          m.month_start,
          'YYYY-MM-DD'
        ) AS start_date,

        TO_CHAR(
          m.month_end,
          'YYYY-MM-DD'
        ) AS end_date,

        i.received_amount::float
          AS received_amount,

        i.refunded_amount::float
          AS refunded_amount,

        i.net_income::float
          AS net_income,

        e.expected_amount::float
          AS expected_amount,

        e.expected_orders_count,

        (
          i.net_income + e.expected_amount
        )::float AS expected_total,

        e.previous_months_debt::float
          AS previous_months_debt,

        e.previous_months_debt_count,

        e.future_months_outstanding::float
          AS future_months_outstanding,

        e.undated_outstanding::float
          AS undated_outstanding

      FROM month_info m

      CROSS JOIN month_income i

      CROSS JOIN expected e
      `,
      [userId]
    );
    // 9. Формируем итоговые показатели

    const summary =
      summaryResult.rows[0];

    const previous =
      previousResult.rows[0];

    function calculateGrowth(current, previousValue) {
      if (previousValue <= 0) {
        return current === previousValue
          ? 0
          : null;
      }

      return Number(
        (
          (
            (current - previousValue)
            / previousValue
          ) * 100
        ).toFixed(1)
      );
    }

    const accounts = accountsResult.rows.map(
      (account) => ({
        ...account,

        percentage:
          summary.received_amount > 0

            ? Number(
                (
                  account.received_amount /
                  summary.received_amount *
                  100
                ).toFixed(1)
              )

            : 0
      })
    );

    await db.query('COMMIT');

    return res.json({
      period: {
        start_date,
        end_date,
        timezone: 'Asia/Almaty'
      },

      summary,

      previous_period: previous,

      growth: {
        total_income: calculateGrowth(
          summary.total_income,
          previous.total_income
        ),

        received_amount: calculateGrowth(
          summary.received_amount,
          previous.received_amount
        ),

        refunded_amount: calculateGrowth(
          summary.refunded_amount,
          previous.refunded_amount
        ),

        payments_count: calculateGrowth(
          summary.payments_count,
          previous.payments_count
        ),

        average_daily_income: calculateGrowth(
          summary.average_daily_income,
          previous.average_daily_income
        )
      },

      dynamics: dynamicsResult.rows,

      accounts,

      outstanding: {
        ...outstandingResult.rows[0],

        scope: 'ALL_CURRENT_ORDERS'
      },

      best_day:
        bestDayResult.rows[0] || null,

      best_month:
        bestMonthResult.rows[0] || null,

            expected_monthly: {
        ...expectedMonthlyResult.rows[0],

        method: 'EXISTING_ORDERS'
      }
    });

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK')
        .catch(console.error);
    }

    if (
      error.code === '22007' ||
      error.code === '22008'
    ) {
      return res.status(400).json({
        message: 'Некорректный период аналитики'
      });
    }

    return handleFinanceError(res, error);

  } finally {
    if (db) {
      db.release();
    }
  }
});

// ==========================================
// SALES ANALYTICS
// ==========================================

app.get('/analytics/sales', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { start_date, end_date } = req.query;

  let db;

  try {
    validateAnalyticsPeriod(
      start_date,
      end_date
    );

    db = await pool.connect();

    await db.query(
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'
    );

    const params = [
      userId,
      start_date,
      end_date
    ];

    const completedOrdersCTE = `
      WITH completed_orders AS (
        SELECT *

        FROM orders

        WHERE user_id = $1
          AND status = 'COMPLETED'
          AND order_date BETWEEN $2::date AND $3::date
      )
    `;


    // 1. Основные показатели продаж

    const summaryResult = await db.query(
      `
      ${completedOrdersCTE}

      SELECT
        COUNT(*)::int AS orders_count,

        COALESCE(
          SUM(total),
          0
        )::float AS total_sales,

        ROUND(
          COALESCE(AVG(total), 0),
          2
        )::float AS average_check,

        COALESCE(
          SUM(subtotal),
          0
        )::float AS gross_sales,

        COALESCE(
          SUM(subtotal - total),
          0
        )::float AS total_discounts,

        COALESCE(
          (
            SELECT SUM(
              oi.quantity * oi.pieces_per_portion
            )

            FROM order_items oi

            JOIN completed_orders o
              ON o.id = oi.order_id
          ),
          0
        )::float AS total_pieces

      FROM completed_orders
      `,
      params
    );


    // 2. Заказы по статусам

    const statusesResult = await db.query(
      `
      SELECT
        COUNT(*) FILTER (
          WHERE status = 'ACCEPTED'
        )::int AS accepted_count,

        COUNT(*) FILTER (
          WHERE status = 'IN_PROGRESS'
        )::int AS in_progress_count,

        COUNT(*) FILTER (
          WHERE status = 'AWAITING_PICKUP'
        )::int AS awaiting_pickup_count,

        COUNT(*) FILTER (
          WHERE status = 'COMPLETED'
        )::int AS completed_count,

        COUNT(*) FILTER (
          WHERE status = 'CANCELLED'
        )::int AS cancelled_count,

        COUNT(*) FILTER (
          WHERE status IN (
            'ACCEPTED',
            'IN_PROGRESS',
            'AWAITING_PICKUP'
          )
        )::int AS active_count,

        COALESCE(
          SUM(total) FILTER (
            WHERE status IN (
              'ACCEPTED',
              'IN_PROGRESS',
              'AWAITING_PICKUP'
            )
          ),
          0
        )::float AS active_orders_value,

        COALESCE(
          SUM(total) FILTER (
            WHERE status = 'CANCELLED'
          ),
          0
        )::float AS cancelled_orders_value

      FROM orders

      WHERE user_id = $1
        AND status <> 'DRAFT'
        AND order_date BETWEEN $2::date AND $3::date
      `,
      params
    );


    // 3. Новые и повторные клиенты

    const clientsResult = await db.query(
      `
      ${completedOrdersCTE},

      first_orders AS (
        SELECT
          client_id,

          MIN(order_date) AS first_order_date

        FROM orders

        WHERE user_id = $1
          AND status = 'COMPLETED'
          AND client_id IS NOT NULL
          AND order_date IS NOT NULL

        GROUP BY client_id
      ),

      period_clients AS (
        SELECT DISTINCT client_id

        FROM completed_orders

        WHERE client_id IS NOT NULL
      )

      SELECT
        COUNT(*) FILTER (
          WHERE f.first_order_date
            BETWEEN $2::date AND $3::date
        )::int AS new_clients,

        COUNT(*) FILTER (
          WHERE f.first_order_date < $2::date
        )::int AS repeat_clients

      FROM period_clients pc

      JOIN first_orders f
        ON f.client_id = pc.client_id
      `,
      params
    );


    // 4. Наиболее активные клиенты

    const topClientsResult = await db.query(
      `
      ${completedOrdersCTE}

      SELECT
        c.id AS client_id,

        c.name AS client_name,

        c.is_active,

        COUNT(o.id)::int AS orders_count,

        SUM(o.total)::float AS total_sales,

        ROUND(
          AVG(o.total),
          2
        )::float AS average_check,

        MAX(o.order_date)::text AS last_order_date

      FROM completed_orders o

      JOIN clients c
        ON c.id = o.client_id
        AND c.user_id = o.user_id

      GROUP BY
        c.id,
        c.name,
        c.is_active

      ORDER BY
  total_sales DESC,
  orders_count DESC,
  c.name ASC,
  c.id ASC

LIMIT 10
      `,
      params
    );


    // 5. Популярность товаров

    const productsResult = await db.query(
      `
      ${completedOrdersCTE}

      SELECT
        oi.product_id,

        COALESCE(
          p.name,
          oi.name
        ) AS name,

        COALESCE(
          p.is_active,
          false
        ) AS is_active,

        CASE
          WHEN COUNT(DISTINCT oi.unit) = 1
          THEN MIN(oi.unit)
          ELSE 'mixed'
        END AS unit,

        CASE
          WHEN COUNT(DISTINCT oi.unit) = 1
          THEN SUM(oi.quantity)::float
          ELSE NULL
        END AS quantity_sold,

        SUM(
          oi.quantity * oi.pieces_per_portion
        )::float AS total_pieces,

        CASE
          WHEN MIN(oi.pieces_per_portion) =
               MAX(oi.pieces_per_portion)
            AND COUNT(DISTINCT oi.unit) = 1

          THEN MIN(oi.pieces_per_portion)

          ELSE NULL
        END AS pieces_per_portion,

        COUNT(
          DISTINCT oi.unit
        ) > 1 AS has_mixed_units,

        COUNT(
          DISTINCT oi.pieces_per_portion
        ) > 1 AS has_mixed_portions,

        ARRAY_AGG(
          DISTINCT oi.name
        ) AS historical_names,

        COUNT(
          DISTINCT o.id
        )::int AS orders_count,

        ROUND(
          SUM(oi.quantity * oi.price),
          2
        )::float AS gross_revenue,

        ROUND(
          SUM(
            CASE
              WHEN o.subtotal > 0

              THEN
                oi.quantity
                * oi.price
                * o.total
                / o.subtotal

              ELSE 0
            END
          ),
          2
        )::float AS revenue

      FROM order_items oi

      JOIN completed_orders o
        ON o.id = oi.order_id

      LEFT JOIN products p
        ON p.id = oi.product_id
        AND p.user_id = o.user_id

      GROUP BY
        oi.product_id,
        COALESCE(p.name, oi.name),
        COALESCE(p.is_active, false)

      ORDER BY
        total_pieces DESC,
        revenue DESC,
        name ASC
      `,
      params
    );


    // 6. Динамика продаж по дням

    const dynamicsResult = await db.query(
      `
      ${completedOrdersCTE}

      SELECT
        TO_CHAR(
          d.day,
          'YYYY-MM-DD'
        ) AS date,

        COUNT(o.id)::int AS orders_count,

        COALESCE(
          SUM(o.total),
          0
        )::float AS total_sales,

        ROUND(
          COALESCE(AVG(o.total), 0),
          2
        )::float AS average_check

      FROM generate_series(
        $2::date,
        $3::date,
        INTERVAL '1 day'
      ) AS d(day)

      LEFT JOIN completed_orders o
        ON o.order_date = d.day::date

      GROUP BY d.day

      ORDER BY d.day ASC
      `,
      params
    );


    // 7. Загруженность по дням недели

    const weekdaysResult = await db.query(
      `
      ${completedOrdersCTE},

      daily_stats AS (
        SELECT
          d.day::date AS date,

          EXTRACT(
            ISODOW FROM d.day
          )::int AS weekday,

          COUNT(o.id)::int AS orders_count,

          COALESCE(
            SUM(o.total),
            0
          ) AS total_sales

        FROM generate_series(
          $2::date,
          $3::date,
          INTERVAL '1 day'
        ) AS d(day)

        LEFT JOIN completed_orders o
          ON o.order_date = d.day::date

        GROUP BY d.day
      )

      SELECT
        weekday,

        COUNT(*)::int AS days_count,

        SUM(orders_count)::int AS orders_count,

        SUM(total_sales)::float AS total_sales,

        ROUND(
          AVG(orders_count),
          2
        )::float AS average_orders

      FROM daily_stats

      GROUP BY weekday

      ORDER BY weekday ASC
      `,
      params
    );


    // 8. Предыдущий аналогичный период

    const previousResult = await db.query(
      `
      SELECT
        COUNT(*)::int AS orders_count,

        COALESCE(
          SUM(total),
          0
        )::float AS total_sales,

        ROUND(
          COALESCE(AVG(total), 0),
          2
        )::float AS average_check,

        COALESCE(
          SUM(subtotal),
          0
        )::float AS gross_sales,

        COALESCE(
          SUM(subtotal - total),
          0
        )::float AS total_discounts

      FROM orders

      WHERE user_id = $1
        AND status = 'COMPLETED'

        AND order_date BETWEEN

          (
            $2::date -
            ($3::date - $2::date + 1)
          )

          AND ($2::date - 1)
      `,
      params
    );


    // 9. Товары без продаж за период

    const unsoldProductsResult = await db.query(
      `
      ${completedOrdersCTE}

      SELECT
        p.id AS product_id,

        p.name,

        p.unit,

        p.is_active,

        CASE
          WHEN p.unit = 'piece'
          THEN 1
          ELSE p.pieces_per_portion
        END AS pieces_per_portion,

        0 AS quantity_sold,

        0 AS total_pieces,

        0 AS orders_count,

        0 AS gross_revenue,

        0 AS revenue

      FROM products p

      WHERE p.user_id = $1
        AND p.is_active = true

        AND NOT EXISTS (
          SELECT 1

          FROM order_items oi

          JOIN completed_orders o
            ON o.id = oi.order_id

          WHERE oi.product_id = p.id
        )

      ORDER BY
        p.name ASC,
        p.id ASC
      `,
      params
    );


    // 10. Формирование итогового ответа

    const summary =
      summaryResult.rows[0];

    const previous =
      previousResult.rows[0];

    const clients =
      clientsResult.rows[0];

    const clientsCount =
      clients.new_clients +
      clients.repeat_clients;

    function calculateGrowth(current, previousValue) {
      if (previousValue === 0) {
        return current === 0
          ? 0
          : null;
      }

      return Number(
        (
          (
            (current - previousValue)
            / previousValue
          ) * 100
        ).toFixed(1)
      );
    }

    function calculatePercentage(value, total) {
      if (total === 0) {
        return 0;
      }

      return Number(
        (
          value / total * 100
        ).toFixed(1)
      );
    }

    const weekdays = Array.from(
      { length: 7 },
      (_, index) => {
        const weekday = index + 1;

        return (
          weekdaysResult.rows.find(
            (row) => row.weekday === weekday
          ) || {
            weekday,
            days_count: 0,
            orders_count: 0,
            total_sales: 0,
            average_orders: 0
          }
        );
      }
    );

    await db.query('COMMIT');

    return res.json({
      period: {
        start_date,
        end_date,

        date_basis: 'ORDER_DATE',

        timezone: 'Asia/Almaty'
      },

      summary: {
        ...summary,

        new_clients:
          clients.new_clients,

        repeat_clients:
          clients.repeat_clients,

        new_clients_percentage:
          calculatePercentage(
            clients.new_clients,
            clientsCount
          ),

        repeat_clients_percentage:
          calculatePercentage(
            clients.repeat_clients,
            clientsCount
          ),

        cancelled_orders_count:
          statusesResult.rows[0].cancelled_count
      },

      previous_period: previous,

      growth: {
        total_sales: calculateGrowth(
          summary.total_sales,
          previous.total_sales
        ),

        orders_count: calculateGrowth(
          summary.orders_count,
          previous.orders_count
        ),

        average_check: calculateGrowth(
          summary.average_check,
          previous.average_check
        )
      },

      order_statuses:
        statusesResult.rows[0],

      products:
        productsResult.rows,

      unsold_products:
        unsoldProductsResult.rows,

      top_clients:
        topClientsResult.rows,

      dynamics:
        dynamicsResult.rows,

      weekdays
    });

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK')
        .catch(console.error);
    }

    if (
      error.code === '22007' ||
      error.code === '22008'
    ) {
      return res.status(400).json({
        message: 'Некорректный период аналитики'
      });
    }

    return handleFinanceError(res, error);

  } finally {
    if (db) {
      db.release();
    }
  }
});

app.get('/products', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  const search =
    typeof req.query.search === 'string'
      ? req.query.search.trim()
      : '';

  const archived = req.query.archived === 'true';

  try {
    const result = await pool.query(
      `
      SELECT
        p.id,
        p.name,
        p.price,
        p.unit,
        p.pieces_per_portion,
        p.icon_key,
        p.is_active,
        p.created_at,
        p.updated_at,

        EXISTS (
          SELECT 1
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          WHERE oi.product_id = p.id
            AND o.user_id = $1
        ) AS has_orders

      FROM products p

      WHERE p.user_id = $1
        AND p.is_active = $2
        AND (
          $3 = ''
          OR STRPOS(
            LOWER(p.name),
            LOWER($3)
          ) > 0
        )

      ORDER BY LOWER(p.name) ASC, p.id ASC
      `,
      [
        userId,
        !archived,
        search
      ]
    );

    return res.json(result.rows);

  } catch (error) {
    console.error('Failed to fetch products:', error);

    return res.status(500).json({
      message: 'Не удалось загрузить список товаров'
    });
  }
});

app.post('/products', authMiddleware, async (req, res) => {
  const {
    name,
    price,
    unit,
    pieces_per_portion,
    allow_duplicate
  } = req.body;

  const userId = req.user.id;

  // Проверяем название

  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({
      message: 'Введите название товара'
    });
  }

  // Проверяем цену

  const numericPrice = Number(price);

  if (
    !['string', 'number'].includes(typeof price) ||
    !Number.isFinite(numericPrice) ||
    numericPrice <= 0 ||
    numericPrice > 9999999999.99 ||
    Number(numericPrice.toFixed(2)) !== numericPrice
  ) {
    return res.status(400).json({
      message: 'Введите корректную цену товара'
    });
  }

  // Проверяем единицу измерения

  if (!['piece', 'portion'].includes(unit)) {
    return res.status(400).json({
      message: 'Выберите единицу измерения'
    });
  }

  // Проверяем количество штук в порции

  const numericPieces = Number(pieces_per_portion);

  if (
    unit === 'portion' &&
    (
      !['string', 'number'].includes(typeof pieces_per_portion) ||
      !Number.isInteger(numericPieces) ||
      numericPieces <= 0 ||
      numericPieces > 2147483647
    )
  ) {
    return res.status(400).json({
      message: 'Количество штук в порции должно быть целым положительным числом'
    });
  }

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    // Защита от одновременного создания дубликатов

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // Проверяем товары с таким же названием

    const duplicates = await db.query(
      `
      SELECT
        id,
        name,
        price,
        unit,
        pieces_per_portion,
        is_active
      FROM products
      WHERE user_id = $1
        AND LOWER(TRIM(name)) = LOWER(TRIM($2))
      ORDER BY is_active DESC, name ASC
      `,
      [userId, name]
    );

    if (
      duplicates.rows.length > 0 &&
      allow_duplicate !== true
    ) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'DUPLICATE_PRODUCT_NAME',
        message: 'Товар с таким названием уже существует',
        duplicates: duplicates.rows
      });
    }

    // Создаём товар

    // Создаём товар

const result = await db.query(
  `
  INSERT INTO products (
    id,
    user_id,
    name,
    price,
    unit,
    pieces_per_portion,
    is_active,
    icon_key
  )
  VALUES (
    gen_random_uuid(),
    $1,
    $2,
    $3,
    $4,
    $5,
    true,
    $6
  )
  RETURNING *
  `,
  [
    userId,
    name.trim(),
    numericPrice,
    unit,
    unit === 'portion'
      ? numericPieces
      : null,
    getRandomProductIcon()
  ]
);

    await db.query('COMMIT');

    return res.status(201).json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    console.error('Failed to create product:', error);

    return res.status(500).json({
      message: 'Не удалось создать товар'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});


app.patch('/products/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const {
    name,
    price,
    unit,
    pieces_per_portion,
    allow_duplicate
  } = req.body;

  // Проверяем название

  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({
      message: 'Введите название товара'
    });
  }

  // Проверяем цену

  const numericPrice = Number(price);

  if (
    !['string', 'number'].includes(typeof price) ||
    !Number.isFinite(numericPrice) ||
    numericPrice <= 0 ||
    numericPrice > 9999999999.99 ||
    Number(numericPrice.toFixed(2)) !== numericPrice
  ) {
    return res.status(400).json({
      message: 'Введите корректную цену товара'
    });
  }

  // Проверяем единицу измерения

  if (!['piece', 'portion'].includes(unit)) {
    return res.status(400).json({
      message: 'Выберите единицу измерения'
    });
  }

  // Проверяем размер порции

  const numericPieces = Number(pieces_per_portion);

  if (
    unit === 'portion' &&
    (
      !['string', 'number'].includes(typeof pieces_per_portion) ||
      !Number.isInteger(numericPieces) ||
      numericPieces <= 0 ||
      numericPieces > 2147483647
    )
  ) {
    return res.status(400).json({
      message: 'Количество штук в порции должно быть целым положительным числом'
    });
  }

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // Получаем существующий товар

    const existingResult = await db.query(
      `
      SELECT *
      FROM products
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (existingResult.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Товар не найден'
      });
    }

    const currentProduct = existingResult.rows[0];

    // Архивные товары сначала необходимо восстановить

    if (!currentProduct.is_active) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'PRODUCT_ARCHIVED',
        message: 'Сначала восстановите товар из архива'
      });
    }

    // Проверяем, изменилось ли название

    const nameChanged =
      currentProduct.name.trim().toLowerCase() !==
      name.trim().toLowerCase();

    // Проверяем дубликаты только при изменении названия

    if (nameChanged && allow_duplicate !== true) {
      const duplicates = await db.query(
        `
        SELECT
          id,
          name,
          price,
          unit,
          pieces_per_portion,
          is_active
        FROM products
        WHERE user_id = $1
          AND id <> $2
          AND LOWER(TRIM(name)) = LOWER(TRIM($3))
        ORDER BY is_active DESC, name ASC
        `,
        [userId, id, name]
      );

      if (duplicates.rows.length > 0) {
        await db.query('ROLLBACK');

        return res.status(409).json({
          code: 'DUPLICATE_PRODUCT_NAME',
          message: 'Товар с таким названием уже существует',
          duplicates: duplicates.rows
        });
      }
    }

    // Обновляем только данные каталога

    const result = await db.query(
      `
      UPDATE products
      SET
        name = $1,
        price = $2,
        unit = $3,
        pieces_per_portion = $4,
        updated_at = NOW()
      WHERE id = $5
        AND user_id = $6
      RETURNING *
      `,
      [
        name.trim(),
        numericPrice,
        unit,
        unit === 'portion'
          ? numericPieces
          : null,
        id,
        userId
      ]
    );

    await db.query('COMMIT');

    return res.json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    console.error('Failed to update product:', error);

    return res.status(500).json({
      message: 'Не удалось изменить товар'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});
// Архивирование товара

app.patch('/products/:id/archive', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // Проверяем существование товара

    const productResult = await db.query(
      `
      SELECT id, name, is_active
      FROM products
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (productResult.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Товар не найден'
      });
    }

    const product = productResult.rows[0];

    // Проверяем, не находится ли товар в архиве

    if (!product.is_active) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'PRODUCT_ALREADY_ARCHIVED',
        message: 'Товар уже находится в архиве'
      });
    }

    // Архивируем товар

    const result = await db.query(
      `
      UPDATE products
      SET
        is_active = false,
        updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
      RETURNING *
      `,
      [id, userId]
    );

    await db.query('COMMIT');

    return res.json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор товара'
      });
    }

    console.error('Failed to archive product:', error);

    return res.status(500).json({
      message: 'Не удалось архивировать товар'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});
// Восстановление товара из архива

app.patch('/products/:id/restore', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // Проверяем существование товара

    const productResult = await db.query(
      `
      SELECT id, name, is_active
      FROM products
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (productResult.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Товар не найден'
      });
    }

    const product = productResult.rows[0];

    // Проверяем текущий статус товара

    if (product.is_active) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'PRODUCT_ALREADY_ACTIVE',
        message: 'Товар уже находится в активном каталоге'
      });
    }

    // Восстанавливаем товар

    const result = await db.query(
      `
      UPDATE products
      SET
        is_active = true,
        updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
      RETURNING *
      `,
      [id, userId]
    );

    await db.query('COMMIT');

    return res.json(result.rows[0]);

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор товара'
      });
    }

    console.error('Failed to restore product:', error);

    return res.status(500).json({
      message: 'Не удалось восстановить товар'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});

// Окончательное удаление товара

app.delete('/products/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  let db;

  try {
    db = await pool.connect();

    await db.query('BEGIN');

    await db.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // Проверяем существование товара

    const productResult = await db.query(
      `
      SELECT id, name, is_active
      FROM products
      WHERE id = $1
        AND user_id = $2
      FOR UPDATE
      `,
      [id, userId]
    );

    if (productResult.rows.length === 0) {
      await db.query('ROLLBACK');

      return res.status(404).json({
        message: 'Товар не найден'
      });
    }

    // Проверяем наличие товара в заказах

    const ordersResult = await db.query(
      `
      SELECT
        COUNT(DISTINCT order_id)::int AS orders_count
      FROM order_items
      WHERE product_id = $1
      `,
      [id]
    );

    const ordersCount =
      ordersResult.rows[0].orders_count;

    if (ordersCount > 0) {
      await db.query('ROLLBACK');

      return res.status(409).json({
        code: 'PRODUCT_HAS_ORDERS',
        message: 'Товар используется в заказах. Его можно архивировать, но нельзя удалить',
        orders_count: ordersCount
      });
    }

    // Окончательно удаляем товар

    await db.query(
      `
      DELETE FROM products
      WHERE id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    await db.query('COMMIT');

    return res.status(204).send();

  } catch (error) {
    if (db) {
      await db.query('ROLLBACK').catch(console.error);
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор товара'
      });
    }

    if (error.code === '23503') {
      return res.status(409).json({
        code: 'PRODUCT_HAS_ORDERS',
        message: 'Нельзя удалить товар, связанный с заказами'
      });
    }

    console.error('Failed to delete product:', error);

    return res.status(500).json({
      message: 'Не удалось удалить товар'
    });

  } finally {
    if (db) {
      db.release();
    }
  }
});


// ==========================================
// ACCOUNTS
// ==========================================

const ACCOUNT_TYPES = [
  'KASPI',
  'CASH',
  'BANK',
  'OTHER'
];

function financeError(message, status = 400, code = null) {
  const error = new Error(message);
  error.status = status;
  error.publicCode = code;
  return error;
}

function handleFinanceError(res, error) {
  if (error.status) {
    return res.status(error.status).json({
      code: error.publicCode,
      message: error.message
    });
  }

  if (error.code === '22P02') {
    return res.status(400).json({
      message: 'Некорректный идентификатор'
    });
  }

  if (
    error.code === '23503' ||
    error.code === '23514'
  ) {
    return res.status(409).json({
      message: 'Операция нарушает целостность финансовых данных'
    });
  }

  if (
    error.code === '40001' ||
    error.code === '40P01'
  ) {
    return res.status(409).json({
      code: 'CONCURRENT_UPDATE',
      message: 'Данные изменились. Повторите попытку'
    });
  }

  console.error('Finance error:', error);

  return res.status(500).json({
    message: 'Не удалось выполнить финансовую операцию'
  });
}


// Общая финансовая транзакция

function normalizeRequestData(value) {
  if (Array.isArray(value)) {
    return value.map(normalizeRequestData);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [
          key,
          normalizeRequestData(value[key])
        ])
    );
  }

  return value;
}


function getIdempotencyOptions(req, responseStatus = 200) {
  const key = req.get('Idempotency-Key');

  if (!key) {
    return null;
  }

  if (
    key.length > 128 ||
    !/^[a-zA-Z0-9_-]+$/.test(key)
  ) {
    throw financeError(
      'Некорректный идентификатор операции'
    );
  }

  const operation =
    `${req.method} ${req.baseUrl}${req.path}`;

  const requestHash = createHash('sha256')
    .update(
      JSON.stringify(
        normalizeRequestData({
          operation,
          body: req.body ?? {}
        })
      )
    )
    .digest('hex');

  return {
    key,
    operation,
    requestHash,
    responseStatus
  };
}


async function findIdempotentResult(
  db,
  userId,
  options
) {
  const result = await db.query(
    `
    SELECT *
    FROM idempotency_keys

    WHERE user_id = $1
      AND request_key = $2

    FOR UPDATE
    `,
    [userId, options.key]
  );

  if (!result.rows.length) {
    return {
      found: false
    };
  }

  const existing = result.rows[0];

  if (
    existing.operation !== options.operation ||
    existing.request_hash !== options.requestHash
  ) {
    throw financeError(
      'Идентификатор уже использован для другой операции',
      409,
      'IDEMPOTENCY_KEY_CONFLICT'
    );
  }

  if (!existing.completed_at) {
    throw financeError(
      'Операция ещё выполняется',
      409,
      'OPERATION_IN_PROGRESS'
    );
  }

  return {
    found: true,
    body: existing.response_body
  };
}


async function saveIdempotentResult(
  db,
  userId,
  options,
  result
) {
  await db.query(
    `
    INSERT INTO idempotency_keys (
      user_id,
      request_key,
      operation,
      request_hash,
      response_status,
      response_body,
      completed_at
    )

    VALUES (
      $1, $2, $3, $4,
      $5, $6::jsonb, NOW()
    )
    `,
    [
      userId,
      options.key,
      options.operation,
      options.requestHash,
      options.responseStatus,
      JSON.stringify(result ?? null)
    ]
  );
}

async function runFinanceTransaction(
  userId,
  callback,
  options = null
) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    const userResult = await db.query(
      `
      SELECT id
      FROM users
      WHERE id = $1
      FOR UPDATE
      `,
      [userId]
    );

    if (!userResult.rows.length) {
      throw financeError(
        'Пользователь не найден',
        401
      );
    }

    if (options) {
      const existing =
        await findIdempotentResult(
          db,
          userId,
          options
        );

      if (existing.found) {
        await db.query('COMMIT');

        return existing.body;
      }
    }

    const result = await callback(db);

    if (options) {
      await saveIdempotentResult(
        db,
        userId,
        options,
        result
      );
    }

    await db.query('COMMIT');

    return result;

  } catch (error) {
    await db.query('ROLLBACK')
      .catch(console.error);

    throw error;

  } finally {
    db.release();
  }
}


// Проверка данных счёта

function validateAccountData(name, type) {
  if (
    typeof name !== 'string' ||
    !name.trim()
  ) {
    throw financeError(
      'Введите название счёта'
    );
  }

  if (!ACCOUNT_TYPES.includes(type)) {
    throw financeError(
      'Недопустимый тип счёта'
    );
  }

  return {
    name: name.trim(),
    type
  };
}


// Получение счёта с блокировкой

async function lockFinanceAccount(db, userId, accountId) {
  const result = await db.query(
    `
    SELECT *
    FROM accounts
    WHERE id = $1
      AND user_id = $2
    FOR UPDATE
    `,
    [accountId, userId]
  );

  if (!result.rows.length) {
    throw financeError(
      'Счёт не найден',
      404
    );
  }

  return result.rows[0];
}


// Получение счетов и балансов

async function getUserAccounts(
  db,
  userId,
  accountId = null,
  archived = false
) {
  const result = await db.query(
    `
    SELECT
      a.*,

      COALESCE(p.total, 0)
      + COALESCE(outgoing.total, 0)
      + COALESCE(incoming.total, 0)
      AS balance,

      (
        p.has_payments
        OR outgoing.has_transactions
        OR incoming.has_transactions
        OR EXISTS (
          SELECT 1
          FROM payment_history ph
          WHERE ph.user_id = a.user_id
            AND (
              ph.old_data->>'account_id' = a.id::text
              OR ph.new_data->>'account_id' = a.id::text
            )
        )
        OR EXISTS (
          SELECT 1 FROM refund_history rh WHERE rh.user_id = a.user_id
          AND (rh.old_data->>'account_id' = a.id::text OR rh.new_data->>'account_id' = a.id::text)
        )
      ) AS has_history

    FROM accounts a

    LEFT JOIN LATERAL (
      SELECT
        SUM(p.amount) AS total,
        COUNT(*) > 0 AS has_payments

      FROM payments p

      JOIN orders o
        ON o.id = p.order_id

      WHERE p.account_id = a.id
        AND o.user_id = a.user_id
    ) p ON true

    LEFT JOIN LATERAL (
      SELECT
        SUM(
          CASE
            WHEN at.type = 'TRANSFER'
            THEN -at.amount
            ELSE at.amount
          END
        ) AS total,

        COUNT(*) > 0 AS has_transactions

      FROM account_transactions at

      WHERE at.account_id = a.id
        AND at.user_id = a.user_id
    ) outgoing ON true

    LEFT JOIN LATERAL (
      SELECT
        SUM(at.amount) AS total,
        COUNT(*) > 0 AS has_transactions

      FROM account_transactions at

      WHERE at.related_account_id = a.id
        AND at.user_id = a.user_id
        AND at.type = 'TRANSFER'
    ) incoming ON true

    WHERE a.user_id = $1

      AND (
        $2::uuid IS NULL
        OR a.id = $2::uuid
      )

      AND (
        $2::uuid IS NOT NULL
        OR a.is_active = NOT $3::boolean
      )

    ORDER BY
      a.name ASC,
      a.id ASC
    `,
    [userId, accountId, archived]
  );

  return result.rows;
}


// GET /accounts

app.get('/accounts', authMiddleware, async (req, res) => {
  try {
    const accounts = await getUserAccounts(
      pool,
      req.user.id,
      null,
      req.query.archived === 'true'
    );

    return res.json(accounts);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// GET /accounts/:id

app.get('/accounts/:id', authMiddleware, async (req, res) => {
  try {
    const accounts = await getUserAccounts(
      pool,
      req.user.id,
      req.params.id
    );

    if (!accounts.length) {
      throw financeError(
        'Счёт не найден',
        404
      );
    }

    return res.json(accounts[0]);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// POST /accounts

app.post('/accounts', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  try {
    const { name, type } = validateAccountData(
      req.body?.name,
      req.body?.type
    );

    const account = await runFinanceTransaction(
      userId,
      async (db) => {
        const result = await db.query(
          `
          INSERT INTO accounts (
            id,
            user_id,
            name,
            type,
            is_active
          )

          VALUES (
            gen_random_uuid(),
            $1,
            $2,
            $3,
            true
          )

          RETURNING id
          `,
          [userId, name, type]
        );

        const accounts = await getUserAccounts(
          db,
          userId,
          result.rows[0].id
        );

        return accounts[0];
      },
      getIdempotencyOptions(req, 201)
    );

    return res.status(201).json(account);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// PATCH /accounts/:id

app.patch('/accounts/:id', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const account = await runFinanceTransaction(
      userId,
      async (db) => {
        const existing = await lockFinanceAccount(
          db,
          userId,
          id
        );

        if (!existing.is_active) {
          throw financeError(
            'Сначала восстановите счёт из архива',
            409,
            'ACCOUNT_ARCHIVED'
          );
        }

        const { name, type } = validateAccountData(
          req.body?.name ?? existing.name,
          req.body?.type ?? existing.type
        );

        await db.query(
          `
          UPDATE accounts

          SET
            name = $1,
            type = $2,
            updated_at = NOW()

          WHERE id = $3
            AND user_id = $4
          `,
          [name, type, id, userId]
        );

        const accounts = await getUserAccounts(
          db,
          userId,
          id
        );

        return accounts[0];
      }
    );

    return res.json(account);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// PATCH /accounts/:id/archive

app.patch('/accounts/:id/archive', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const account = await runFinanceTransaction(
      userId,
      async (db) => {
        const existing = await lockFinanceAccount(
          db,
          userId,
          id
        );

        const accounts = await getUserAccounts(
          db,
          userId,
          id
        );

        const current = accounts[0];

        if (!existing.is_active) {
          return current;
        }

        if (Number(current.balance) !== 0) {
          throw financeError(
            'Перед архивированием необходимо обнулить баланс счёта',
            409,
            'ACCOUNT_HAS_BALANCE'
          );
        }

        if (req.body?.confirm !== true) {
          throw financeError(
            'Подтвердите архивирование счёта',
            409,
            'ACCOUNT_ARCHIVE_CONFIRMATION_REQUIRED'
          );
        }

        await db.query(
          `
          UPDATE accounts

          SET
            is_active = false,
            updated_at = NOW()

          WHERE id = $1
            AND user_id = $2
          `,
          [id, userId]
        );

        const updated = await getUserAccounts(
          db,
          userId,
          id
        );

        return updated[0];
      }
    );

    return res.json(account);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// PATCH /accounts/:id/restore

app.patch('/accounts/:id/restore', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const account = await runFinanceTransaction(
      userId,
      async (db) => {
        await lockFinanceAccount(
          db,
          userId,
          id
        );

        await db.query(
          `
          UPDATE accounts

          SET
            is_active = true,
            updated_at = NOW()

          WHERE id = $1
            AND user_id = $2
            AND is_active = false
          `,
          [id, userId]
        );

        const accounts = await getUserAccounts(
          db,
          userId,
          id
        );

        return accounts[0];
      }
    );

    return res.json(account);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// DELETE /accounts/:id

app.delete('/accounts/:id', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    await runFinanceTransaction(
      userId,
      async (db) => {
        await lockFinanceAccount(
          db,
          userId,
          id
        );

        const accounts = await getUserAccounts(
          db,
          userId,
          id
        );

        const account = accounts[0];

        if (account.has_history) {
          throw financeError(
            'Счёт имеет финансовую историю. Его можно только архивировать',
            409,
            'ACCOUNT_HAS_HISTORY'
          );
        }

        if (Number(account.balance) !== 0) {
          throw financeError(
            'Нельзя удалить счёт с ненулевым балансом',
            409,
            'ACCOUNT_HAS_BALANCE'
          );
        }

        if (req.body?.confirm !== true) {
          throw financeError(
            'Подтвердите удаление счёта',
            409,
            'ACCOUNT_DELETE_CONFIRMATION_REQUIRED'
          );
        }

        await db.query(
          `
          DELETE FROM accounts

          WHERE id = $1
            AND user_id = $2
          `,
          [id, userId]
        );
      }
    );

    return res.status(204).send();

  } catch (error) {
    return handleFinanceError(res, error);
  }
});
// ==========================================
// PAYMENTS
// ==========================================

function validateFinanceAmount(amount) {
  if (
    !['number', 'string'].includes(typeof amount) ||
    String(amount).trim() === ''
  ) {
    throw financeError('Введите сумму');
  }

  const value = Number(amount);

  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 9999999999.99
  ) {
    throw financeError('Некорректная сумма');
  }

  if (
    Math.abs(value * 100 - Math.round(value * 100)) >
    0.0001
  ) {
    throw financeError(
      'Допускается не более двух знаков после запятой'
    );
  }

  return Number(value.toFixed(2));
}


function validateFinanceDate(value) {
  if (value === undefined || value === null) {
    return new Date().toISOString();
  }

  const date = validateTaskDeadline(value);

  if (!date) {
    throw financeError('Укажите дату операции');
  }

  return date;
}


function normalizeFinanceNote(note) {
  if (note === undefined || note === null) {
    return null;
  }

  if (typeof note !== 'string') {
    throw financeError('Некорректное примечание');
  }

  return note.trim() || null;
}


function validateFinanceReason(reason) {
  if (
    typeof reason !== 'string' ||
    !reason.trim()
  ) {
    throw financeError(
      'Укажите причину изменения'
    );
  }

  return reason.trim();
}


// Получение заказа с блокировкой

async function lockFinanceOrder(db, userId, orderId) {
  const result = await db.query(
    `
    SELECT *
    FROM orders
    WHERE id = $1
      AND user_id = $2
    FOR UPDATE
    `,
    [orderId, userId]
  );

  if (!result.rows.length) {
    throw financeError(
      'Заказ не найден',
      404
    );
  }

  return result.rows[0];
}


// Проверка возможности оплаты

function validateOrderPaymentStatus(order) {
  if (
    ![
      'ACCEPTED',
      'IN_PROGRESS',
      'AWAITING_PICKUP',
      'COMPLETED'
    ].includes(order.status)
  ) {
    throw financeError(
      'Оплата заказа в данном статусе недоступна',
      409,
      'ORDER_PAYMENT_FORBIDDEN'
    );
  }
}


// Проверка финансового состояния заказа

function validateOrderNetPayment(order, netAmount) {
  const normalized = Number(
    netAmount.toFixed(2)
  );

  if (normalized < 0) {
    throw financeError(
      'Сумма возвратов не может превышать сумму оплат',
      409,
      'REFUNDS_EXCEED_PAYMENTS'
    );
  }

  if (
    order.status !== 'CANCELLED' &&
    normalized > Number(order.total)
  ) {
    throw financeError(
      'Сумма оплат превышает стоимость заказа',
      409,
      'ORDER_OVERPAYMENT'
    );
  }
}


// Проверка будущего баланса счёта

async function validateAccountBalanceChange(
  db,
  userId,
  accountId,
  delta
) {
  const account = await getAccountBalance(
    db,
    userId,
    accountId
  );

  if (!account) {
    throw financeError('Счёт не найден', 404);
  }

  const newBalance = Number(
    (Number(account.balance) + delta).toFixed(2)
  );

  if (newBalance < 0) {
    throw financeError(
      'Недостаточно средств на счёте',
      409,
      'INSUFFICIENT_ACCOUNT_BALANCE'
    );
  }

  return newBalance;
}


// Получение отдельного платежа

async function lockFinancePayment(
  db,
  userId,
  paymentId
) {
  const result = await db.query(
    `
    SELECT
      p.*,
      to_jsonb(p) AS snapshot

    FROM payments p

    JOIN orders o
      ON o.id = p.order_id

    WHERE p.id = $1
      AND o.user_id = $2

    FOR UPDATE OF p
    `,
    [paymentId, userId]
  );

  if (!result.rows.length) {
    throw financeError(
      'Платёж не найден',
      404
    );
  }

  return result.rows[0];
}


// История изменения платежей

async function savePaymentHistory(
  db,
  userId,
  payment,
  action,
  newData,
  reason
) {
  await db.query(
    `
    INSERT INTO payment_history (
      user_id,
      payment_id,
      order_id,
      action,
      old_data,
      new_data,
      reason
    )

    VALUES (
      $1, $2, $3, $4,
      $5::jsonb,
      $6::jsonb,
      $7
    )
    `,
    [
      userId,
      payment.id,
      payment.order_id,
      action,
      JSON.stringify(payment.snapshot),
      newData
        ? JSON.stringify(newData)
        : null,
      reason
    ]
  );
}


// GET /orders/:id/payments

app.get('/orders/:id/payments', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const orderResult = await pool.query(
      `
      SELECT id
      FROM orders
      WHERE id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    if (!orderResult.rows.length) {
      throw financeError(
        'Заказ не найден',
        404
      );
    }

    const result = await pool.query(
      `
      SELECT
        p.*,
        a.name AS account_name,
        a.type AS account_type,
        a.is_active AS account_is_active

      FROM payments p

      JOIN accounts a
        ON a.id = p.account_id
        AND a.user_id = $2

      JOIN orders o
        ON o.id = p.order_id

      WHERE p.order_id = $1
        AND o.user_id = $2

      ORDER BY
        p.payment_date DESC,
        p.created_at DESC,
        p.id DESC
      `,
      [id, userId]
    );

    return res.json(result.rows);

  } catch (error) {
    return handleFinanceError(res, error);
  }
}
    );


// POST /orders/:id/payments

app.post('/orders/:id/payments', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const {
      account_id,
      amount,
      payment_date,
      note
    } = req.body ?? {};

    const paymentAmount =
      validateFinanceAmount(amount);

    const paymentDate =
      validateFinanceDate(payment_date);

    const paymentNote =
      normalizeFinanceNote(note);

    if (!account_id) {
      throw financeError('Выберите счёт');
    }

    const payment = await runFinanceTransaction(
      userId,
      async (db) => {
        const order = await lockFinanceOrder(
          db,
          userId,
          id
        );

        validateOrderPaymentStatus(order);

        const account = await lockFinanceAccount(
          db,
          userId,
          account_id
        );

        if (!account.is_active) {
          throw financeError(
            'Счёт находится в архиве',
            409,
            'ACCOUNT_ARCHIVED'
          );
        }

        const summary = await getOrderPaymentSummary(
          db,
          userId,
          id
        );

        validateOrderNetPayment(
          order,
          summary.netPaidAmount + paymentAmount
        );

        await validateAccountBalanceChange(
          db,
          userId,
          account_id,
          paymentAmount
        );

        const result = await db.query(
          `
          INSERT INTO payments (
            id,
            order_id,
            account_id,
            amount,
            payment_date,
            note
          )

          VALUES (
            gen_random_uuid(),
            $1, $2, $3, $4, $5
          )

          RETURNING *
          `,
          [
            id,
            account_id,
            paymentAmount,
            paymentDate,
            paymentNote
          ]
        );

        return result.rows[0];
      },
      getIdempotencyOptions(req, 201)
    );

    return res.status(201).json(payment);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// PATCH /payments/:id

app.patch('/payments/:id', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const body = req.body ?? {};

    const payment = await runFinanceTransaction(
      userId,
      async (db) => {
        const existing = await lockFinancePayment(
          db,
          userId,
          id
        );

        const order = await lockFinanceOrder(
          db,
          userId,
          existing.order_id
        );

        if (order.status === 'DRAFT') {
          throw financeError(
            'Нельзя редактировать оплату черновика',
            409
          );
        }

        const newAmount =
          body.amount === undefined
            ? Number(existing.amount)
            : validateFinanceAmount(body.amount);

        const newAccountId =
          body.account_id === undefined
            ? existing.account_id
            : body.account_id;

        const newDate =
          body.payment_date === undefined
            ? new Date(
                existing.payment_date
              ).toISOString()
            : validateFinanceDate(
                body.payment_date
              );

        const newNote =
          body.note === undefined
            ? existing.note
            : normalizeFinanceNote(body.note);

        if (
          typeof newAccountId !== 'string' ||
          !newAccountId.trim()
        ) {
          throw financeError('Выберите счёт');
        }

        const oldAmount = Number(
          existing.amount
        );

        const oldAccount = await lockFinanceAccount(
          db,
          userId,
          existing.account_id
        );

        const newAccount = await lockFinanceAccount(
          db,
          userId,
          newAccountId
        );

        const accountChanged =
          oldAccount.id !== newAccount.id;

        const amountChanged =
          oldAmount !== newAmount;

        const dateChanged =
          newDate !== new Date(
            existing.payment_date
          ).toISOString();

        const noteChanged =
          newNote !== existing.note;

        if (
          !accountChanged &&
          !amountChanged &&
          !dateChanged &&
          !noteChanged
        ) {
          return existing.snapshot;
        }

        const reason = validateFinanceReason(
          body.reason
        );

        if (
          (accountChanged || amountChanged) &&
          (!oldAccount.is_active ||
           !newAccount.is_active)
        ) {
          throw financeError(
            'Сначала восстановите связанные счета из архива',
            409,
            'ACCOUNT_ARCHIVED'
          );
        }

        const summary = await getOrderPaymentSummary(
          db,
          userId,
          existing.order_id
        );

        const newNetAmount =
          summary.netPaidAmount -
          oldAmount +
          newAmount;

        validateOrderNetPayment(
          order,
          newNetAmount
        );

        if (
          order.status === 'CANCELLED' &&
          newAmount > oldAmount
        ) {
          throw financeError(
            'Нельзя увеличивать оплату отменённого заказа',
            409,
            'ORDER_PAYMENT_FORBIDDEN'
          );
        }

        if (accountChanged) {
          await validateAccountBalanceChange(
            db,
            userId,
            oldAccount.id,
            -oldAmount
          );

          await validateAccountBalanceChange(
            db,
            userId,
            newAccount.id,
            newAmount
          );

        } else if (amountChanged) {
          await validateAccountBalanceChange(
            db,
            userId,
            oldAccount.id,
            newAmount - oldAmount
          );
        }

        const result = await db.query(
          `
          UPDATE payments

          SET
            account_id = $1,
            amount = $2,
            payment_date = $3,
            note = $4

          WHERE id = $5

          RETURNING *
          `,
          [
            newAccount.id,
            newAmount,
            newDate,
            newNote,
            id
          ]
        );

        const updated = result.rows[0];

        await savePaymentHistory(
          db,
          userId,
          existing,
          'UPDATE',
          updated,
          reason
        );

        return updated;
      },
      getIdempotencyOptions(req, 200)
    );

    return res.json(payment);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// DELETE /payments/:id

app.delete('/payments/:id', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const body = req.body ?? {};

    await runFinanceTransaction(
      userId,
      async (db) => {
        const payment = await lockFinancePayment(
          db,
          userId,
          id
        );

        const order = await lockFinanceOrder(
          db,
          userId,
          payment.order_id
        );

        const account = await lockFinanceAccount(
          db,
          userId,
          payment.account_id
        );

        if (body.confirm !== true) {
          throw financeError(
            'Подтвердите удаление ошибочного платежа',
            409,
            'PAYMENT_DELETE_CONFIRMATION_REQUIRED'
          );
        }

        const reason = validateFinanceReason(
          body.reason
        );

        if (!account.is_active) {
          throw financeError(
            'Сначала восстановите счёт из архива',
            409,
            'ACCOUNT_ARCHIVED'
          );
        }

        const amount = Number(payment.amount);

        const summary = await getOrderPaymentSummary(
          db,
          userId,
          payment.order_id
        );

        validateOrderNetPayment(
          order,
          summary.netPaidAmount - amount
        );

        await validateAccountBalanceChange(
          db,
          userId,
          account.id,
          -amount
        );

        await savePaymentHistory(
          db,
          userId,
          payment,
          'DELETE',
          null,
          reason
        );

        await db.query(
          `
          DELETE FROM payments
          WHERE id = $1
          `,
          [id]
        );
      },
      getIdempotencyOptions(req, 200)
    );

    return res.json({
      message: 'Ошибочный платёж удалён',
      deleted_payment_id: id,
      history_preserved: true
    });

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// GET /orders/:id/payment-history

app.get('/orders/:id/payment-history', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const orderResult = await pool.query(
      `
      SELECT id
      FROM orders
      WHERE id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    if (!orderResult.rows.length) {
      throw financeError(
        'Заказ не найден',
        404
      );
    }

    const result = await pool.query(
      `
      SELECT *
      FROM payment_history

      WHERE order_id = $1
        AND user_id = $2

      ORDER BY
        created_at DESC,
        id DESC
      `,
      [id, userId]
    );

    return res.json(result.rows);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});
// ==========================================
// FINANCIAL TRANSACTIONS
// ==========================================


// Проверка активного счёта

async function requireActiveFinanceAccount(
  db,
  userId,
  accountId
) {
  if (
    typeof accountId !== 'string' ||
    !accountId.trim()
  ) {
    throw financeError('Выберите счёт');
  }

  const account = await lockFinanceAccount(
    db,
    userId,
    accountId
  );

  if (!account.is_active) {
    throw financeError(
      'Счёт находится в архиве',
      409,
      'ACCOUNT_ARCHIVED'
    );
  }

  return account;
}


// Создание финансовой операции

async function createAccountTransaction(
  db,
  userId,
  data
) {
  const result = await db.query(
    `
    INSERT INTO account_transactions (
      user_id,
      account_id,
      order_id,
      related_account_id,
      type,
      amount,
      reason,
      operation_date
    )

    VALUES (
      $1, $2, $3, $4,
      $5, $6, $7, $8
    )

    RETURNING *
    `,
    [
      userId,
      data.account_id,
      data.order_id ?? null,
      data.related_account_id ?? null,
      data.type,
      data.amount,
      data.reason ?? null,
      data.operation_date
    ]
  );

  return result.rows[0];
}


// ==========================================
// REFUNDS
// ==========================================


// Получение возвратов заказа

app.get('/orders/:id/refunds', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const orderResult = await pool.query(
      `
      SELECT id
      FROM orders
      WHERE id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    if (!orderResult.rows.length) {
      throw financeError(
        'Заказ не найден',
        404
      );
    }

    const result = await pool.query(
      `
      SELECT
        at.*,
        ABS(at.amount) AS refund_amount,
        a.name AS account_name,
        a.type AS account_type

      FROM account_transactions at

      JOIN accounts a
        ON a.id = at.account_id
        AND a.user_id = at.user_id

      WHERE at.order_id = $1
        AND at.user_id = $2
        AND at.type = 'REFUND'

      ORDER BY
        at.operation_date DESC,
        at.created_at DESC,
        at.id DESC
      `,
      [id, userId]
    );

    return res.json(result.rows);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// Создание возврата

app.post('/orders/:id/refunds', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const body = req.body ?? {};

    const amount = validateFinanceAmount(
      body.amount
    );

    const reason = validateFinanceReason(
      body.reason
    );

    const operationDate = validateFinanceDate(
      body.operation_date
    );

    const result = await runFinanceTransaction(
      userId,
      async (db) => {
        const order = await lockFinanceOrder(
          db,
          userId,
          id
        );

        if (order.status === 'DRAFT') {
          throw financeError(
            'Нельзя оформить возврат по черновику',
            409,
            'ORDER_REFUND_FORBIDDEN'
          );
        }

        const account =
          await requireActiveFinanceAccount(
            db,
            userId,
            body.account_id
          );

        const summary =
          await getOrderPaymentSummary(
            db,
            userId,
            id
          );

        if (amount > summary.netPaidAmount) {
          throw financeError(
            `Максимальная сумма возврата: ${summary.netPaidAmount} ₸`,
            409,
            'REFUND_EXCEEDS_PAYMENT'
          );
        }

        const newBalance =
          await validateAccountBalanceChange(
            db,
            userId,
            account.id,
            -amount
          );

        if (body.confirm !== true) {
          throw financeError(
            'Подтвердите возврат денежных средств',
            409,
            'REFUND_CONFIRMATION_REQUIRED'
          );
        }

        const transaction =
          await createAccountTransaction(
            db,
            userId,
            {
              account_id: account.id,
              order_id: id,
              type: 'REFUND',
              amount: -amount,
              reason,
              operation_date: operationDate
            }
          );

        const updatedSummary =
          await getOrderPaymentSummary(
            db,
            userId,
            id
          );

        return {
          transaction,

          refund_amount: amount,

          received_amount:
            updatedSummary.receivedAmount,

          refunded_amount:
            updatedSummary.refundedAmount,

          paid_amount:
            updatedSummary.netPaidAmount,

          remaining_amount:
            order.status === 'CANCELLED'
              ? 0
              : Number(
                  Math.max(
                    Number(order.total) -
                    updatedSummary.netPaidAmount,
                    0
                  ).toFixed(2)
                ),

          account_balance: newBalance,

          order_status_preserved: true,

          message: 'Возврат успешно оформлен'
        };
      },
      getIdempotencyOptions(req, 201)
    );

    return res.status(201).json(result);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// Исправление ошибочных возвратов с аудитом
async function correctRefund(req, res, deleting) {
  const userId = req.user.id;
  const body = req.body ?? {};
  try {
    const reason = validateFinanceReason(body.reason);
    if (deleting && body.confirm !== true) {
      throw financeError('Подтвердите удаление возврата', 409, 'REFUND_DELETE_CONFIRMATION_REQUIRED');
    }
    const result = await runFinanceTransaction(userId, async db => {
      const found = await db.query(`SELECT * FROM account_transactions
        WHERE id = $1 AND user_id = $2 AND type = 'REFUND' FOR UPDATE`, [req.params.id, userId]);
      const old = found.rows[0];
      if (!old) throw financeError('Возврат не найден', 404);
      const order = await lockFinanceOrder(db, userId, old.order_id);
      if (order.status === 'DRAFT') throw financeError('Нельзя исправлять возврат по черновику', 409);
      const previous = Math.abs(Number(old.amount));
      const amount = deleting ? 0 : body.amount === undefined ? previous : validateFinanceAmount(body.amount);
      const target = deleting ? old.account_id : body.account_id === undefined ? old.account_id : body.account_id;
      if (typeof target !== 'string' || !target.trim()) throw financeError('Выберите счёт');
      const accountId = target.toLowerCase();
      const date = deleting || body.operation_date === undefined ? old.operation_date : validateFinanceDate(body.operation_date);
      const summary = await getOrderPaymentSummary(db, userId, order.id);
      validateOrderNetPayment(order, summary.netPaidAmount + previous - amount);
      const deltas = new Map([[old.account_id, previous]]);
      if (!deleting) deltas.set(accountId, (deltas.get(accountId) || 0) - amount);
      for (const [account, delta] of [...deltas.entries()].sort()) {
        if (delta !== 0) {
          await requireActiveFinanceAccount(db, userId, account);
          await validateAccountBalanceChange(db, userId, account, delta);
        } else await lockFinanceAccount(db, userId, account);
      }
      let updated = null;
      if (deleting) {
        await db.query('DELETE FROM account_transactions WHERE id = $1 AND user_id = $2', [old.id, userId]);
      } else {
        const changed = await db.query(`UPDATE account_transactions SET account_id = $1, amount = $2, operation_date = $3
          WHERE id = $4 AND user_id = $5 RETURNING *`, [accountId, -amount, date, old.id, userId]);
        updated = changed.rows[0];
      }
      await db.query(`INSERT INTO refund_history (user_id, order_id, refund_id, action, old_data, new_data, reason)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`, [userId, order.id, old.id, deleting ? 'DELETE' : 'UPDATE', JSON.stringify(old), updated ? JSON.stringify(updated) : null, reason]);
      const next = await getOrderPaymentSummary(db, userId, order.id);
      return {transaction: updated, refund_id: old.id, received_amount: next.receivedAmount,
        refunded_amount: next.refundedAmount, paid_amount: next.netPaidAmount,
        remaining_amount: order.status === 'CANCELLED' ? 0 : Number(Math.max(0, Number(order.total) - next.netPaidAmount).toFixed(2)),
        history_preserved: true, order_status_preserved: true,
        message: deleting ? 'Возврат удалён' : 'Возврат изменён'};
    }, getIdempotencyOptions(req, 200));
    return res.json(result);
  } catch (error) { return handleFinanceError(res, error); }
}
app.patch('/refunds/:id', authMiddleware, (req,res) => correctRefund(req,res,false));
app.delete('/refunds/:id', authMiddleware, (req,res) => correctRefund(req,res,true));
app.get('/orders/:id/refund-history', authMiddleware, async (req,res) => {
  try {
    const order = await pool.query('SELECT id FROM orders WHERE id = $1 AND user_id = $2', [req.params.id,req.user.id]);
    if (!order.rows.length) throw financeError('Заказ не найден',404);
    const result = await pool.query(`SELECT * FROM refund_history WHERE order_id = $1 AND user_id = $2 ORDER BY created_at DESC,id DESC`, [req.params.id,req.user.id]);
    return res.json(result.rows);
  } catch (error) { return handleFinanceError(res,error); }
});

// ==========================================
// ACCOUNT TRANSFERS
// ==========================================


// Перевод между счетами

app.post('/accounts/transfer', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  try {
    const body = req.body ?? {};

    const amount = validateFinanceAmount(
      body.amount
    );

    const operationDate = validateFinanceDate(
      body.operation_date
    );

    const reason = normalizeFinanceNote(
      body.reason
    );

    const result = await runFinanceTransaction(
      userId,
      async (db) => {
        const source =
          await requireActiveFinanceAccount(
            db,
            userId,
            body.from_account_id
          );

        const target =
          await requireActiveFinanceAccount(
            db,
            userId,
            body.to_account_id
          );

        if (source.id === target.id) {
          throw financeError(
            'Нельзя перевести деньги на тот же счёт'
          );
        }

        const sourceBalance =
          await validateAccountBalanceChange(
            db,
            userId,
            source.id,
            -amount
          );

        const targetBalance =
          await validateAccountBalanceChange(
            db,
            userId,
            target.id,
            amount
          );

        if (body.confirm !== true) {
          throw financeError(
            'Подтвердите перевод',
            409,
            'TRANSFER_CONFIRMATION_REQUIRED'
          );
        }

        const transaction =
          await createAccountTransaction(
            db,
            userId,
            {
              account_id: source.id,

              related_account_id: target.id,

              type: 'TRANSFER',

              amount,

              reason,

              operation_date: operationDate
            }
          );

        return {
          transaction,

          from_account: {
            id: source.id,
            name: source.name,
            balance: sourceBalance
          },

          to_account: {
            id: target.id,
            name: target.name,
            balance: targetBalance
          },

          message: 'Перевод успешно выполнен'
        };
      },
      getIdempotencyOptions(req, 201)
    );

    return res.status(201).json(result);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// ==========================================
// INITIAL BALANCE
// ==========================================


// Установка начального баланса

app.post('/accounts/:id/initial-balance', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const body = req.body ?? {};

    const amount = validateFinanceAmount(
      body.amount
    );

    const operationDate = validateFinanceDate(
      body.operation_date
    );

    const reason =
      normalizeFinanceNote(body.reason) ||
      'Начальный баланс';

    const result = await runFinanceTransaction(
      userId,
      async (db) => {
        const account =
          await requireActiveFinanceAccount(
            db,
            userId,
            id
          );

        const accounts = await getUserAccounts(
          db,
          userId,
          account.id
        );

        const current = accounts[0];

        if (
          current.has_history ||
          Number(current.balance) !== 0
        ) {
          throw financeError(
            'Начальный баланс можно установить только для счёта без финансовой истории',
            409,
            'INITIAL_BALANCE_FORBIDDEN'
          );
        }

        if (body.confirm !== true) {
          throw financeError(
            'Подтвердите начальный баланс',
            409,
            'INITIAL_BALANCE_CONFIRMATION_REQUIRED'
          );
        }

        const transaction =
          await createAccountTransaction(
            db,
            userId,
            {
              account_id: account.id,

              type: 'INITIAL_BALANCE',

              amount,

              reason,

              operation_date: operationDate
            }
          );

        const updated = await getUserAccounts(
          db,
          userId,
          account.id
        );

        return {
          transaction,

          account: updated[0],

          message: 'Начальный баланс установлен'
        };
      },
      getIdempotencyOptions(req, 201)
    );

    return res.status(201).json(result);

  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        code: 'INITIAL_BALANCE_ALREADY_EXISTS',

        message:
          'Начальный баланс уже был установлен'
      });
    }

    return handleFinanceError(res, error);
  }
});


// ==========================================
// BALANCE ADJUSTMENTS
// ==========================================


// Корректировка баланса

app.post('/accounts/:id/adjustments', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const body = req.body ?? {};

    const amount = validateFinanceAmount(
      body.amount
    );

    const reason = validateFinanceReason(
      body.reason
    );

    const operationDate = validateFinanceDate(
      body.operation_date
    );

    if (
      !['INCREASE', 'DECREASE'].includes(
        body.direction
      )
    ) {
      throw financeError(
        'Укажите направление корректировки'
      );
    }

    const delta =
      body.direction === 'INCREASE'
        ? amount
        : -amount;

    const result = await runFinanceTransaction(
      userId,
      async (db) => {
        const account =
          await requireActiveFinanceAccount(
            db,
            userId,
            id
          );

        const current =
          await getAccountBalance(
            db,
            userId,
            account.id
          );

        const newBalance =
          await validateAccountBalanceChange(
            db,
            userId,
            account.id,
            delta
          );

        if (body.confirm !== true) {
          throw financeError(
            'Подтвердите корректировку баланса',
            409,
            'ADJUSTMENT_CONFIRMATION_REQUIRED'
          );
        }

        const transaction =
          await createAccountTransaction(
            db,
            userId,
            {
              account_id: account.id,

              type: 'ADJUSTMENT',

              amount: delta,

              reason,

              operation_date: operationDate
            }
          );

        return {
          transaction,

          account_id: account.id,

          previous_balance:
            Number(current.balance),

          new_balance: newBalance,

          message: 'Баланс успешно скорректирован'
        };
      },
      getIdempotencyOptions(req, 201)
    );

    return res.status(201).json(result);

  } catch (error) {
    return handleFinanceError(res, error);
  }
});


// ==========================================
// ACCOUNT HISTORY
// ==========================================


// История операций по счёту

app.get('/accounts/:id/transactions', authMiddleware, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;
  let db;
  try {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v.slice(0,4) !== '0000' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
    const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Almaty',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const part = t => today.find(p => p.type === t).value;
    const year = Number(part('year')), month = Number(part('month'));
    const startDate = req.query.start_date ?? `${part('year')}-${part('month')}-01`;
    const endDate = req.query.end_date ?? `${part('year')}-${part('month')}-${new Date(Date.UTC(year,month,0)).getUTCDate()}`;
    const direction = req.query.direction ?? 'all';
    const limitRaw = req.query.limit ?? '30';
    if (!uuid.test(id) || !validDate(startDate) || !validDate(endDate) || startDate > endDate || !['all','in','out'].includes(direction) || typeof limitRaw !== 'string' || !/^\d{1,3}$/.test(limitRaw) || Number(limitRaw)<1 || Number(limitRaw)>100) {
      throw financeError('Некорректные параметры истории', 400);
    }
    const limit = Number(limitRaw);
    let cursor = null;
    if (req.query.cursor !== undefined) {
      try {
        if (typeof req.query.cursor !== 'string' || req.query.cursor.length > 2048) throw Error();
        cursor = JSON.parse(Buffer.from(req.query.cursor,'base64url').toString('utf8'));
        if (!cursor || cursor.account !== id || cursor.start !== startDate || cursor.end !== endDate || cursor.direction !== direction || !uuid.test(cursor.id) || !['PAYMENT','TRANSFER','REFUND','INITIAL_BALANCE','ADJUSTMENT'].includes(cursor.type) || ![cursor.date,cursor.created].every(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(v) && Number.isFinite(Date.parse(v)))) throw Error();
      } catch { throw financeError('Некорректный курсор истории',400); }
    }
    db = await pool.connect();
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const accounts = await getUserAccounts(db,userId,id);
    if (!accounts.length) throw financeError('Счёт не найден',404);
    const account = accounts[0];
    const result = await db.query(`
      WITH operations AS (

      SELECT
        p.id,

        'PAYMENT'::text AS type,

        p.amount,

        p.account_id,

        NULL::uuid AS related_account_id,

        p.order_id,

        p.note AS reason,

        p.payment_date AS operation_date,

        p.created_at,

        NULL::text AS related_account_name,

        c.name AS client_name

      FROM payments p

      JOIN orders o
        ON o.id = p.order_id

      LEFT JOIN clients c
        ON c.id = o.client_id
        AND c.user_id = o.user_id

      WHERE p.account_id = $1
        AND o.user_id = $2
        AND p.payment_date >= $3::date::timestamp AT TIME ZONE 'Asia/Almaty'
        AND p.payment_date < ($4::date + 1)::timestamp AT TIME ZONE 'Asia/Almaty'

      UNION ALL

      SELECT
        at.id,

        at.type,

        CASE
          WHEN at.type = 'TRANSFER'
            AND at.account_id = $1
          THEN -at.amount

          ELSE at.amount
        END AS amount,

        $1::uuid AS account_id,

        CASE
          WHEN at.type = 'TRANSFER'
            AND at.account_id = $1
          THEN at.related_account_id

          WHEN at.type = 'TRANSFER'
            AND at.related_account_id = $1
          THEN at.account_id

          ELSE NULL
        END AS related_account_id,

        at.order_id,

        at.reason,

        at.operation_date,

        at.created_at,

        related.name AS related_account_name,

        c.name AS client_name

      FROM account_transactions at

      LEFT JOIN accounts related
        ON related.id = CASE
          WHEN at.type = 'TRANSFER'
            AND at.account_id = $1
          THEN at.related_account_id

          WHEN at.type = 'TRANSFER'
            AND at.related_account_id = $1
          THEN at.account_id

          ELSE NULL
        END
        AND related.user_id = at.user_id

      LEFT JOIN orders o
        ON o.id = at.order_id
        AND o.user_id = at.user_id

      LEFT JOIN clients c
        ON c.id = o.client_id
        AND c.user_id = at.user_id

      WHERE at.user_id = $2
        AND at.operation_date >= $3::date::timestamp AT TIME ZONE 'Asia/Almaty'
        AND at.operation_date < ($4::date + 1)::timestamp AT TIME ZONE 'Asia/Almaty'

        AND (
          at.account_id = $1

          OR (
            at.type = 'TRANSFER'
            AND at.related_account_id = $1
          )
        )


      ), totals AS (
        SELECT COALESCE(SUM(amount) FILTER (WHERE amount > 0),0) AS incoming,
               COALESCE(SUM(-amount) FILTER (WHERE amount < 0),0) AS outgoing
        FROM operations
      ), page AS (
        SELECT operations.*,
          to_char(operation_date AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_date,
          to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created
        FROM operations
        WHERE ($5 = 'all' OR ($5 = 'in' AND amount > 0) OR ($5 = 'out' AND amount < 0))
          AND ($6::timestamptz IS NULL OR (operation_date,created_at,id,type) < ($6::timestamptz,$7::timestamptz,$8::uuid,$9::text))
        ORDER BY operation_date DESC,created_at DESC,id DESC,type DESC
        LIMIT $10
      )
      SELECT totals.*, COALESCE((SELECT json_agg(page ORDER BY operation_date DESC,created_at DESC,id DESC,type DESC) FROM page),'[]'::json) AS transactions FROM totals
    `,[id,userId,startDate,endDate,direction,cursor?.date ?? null,cursor?.created ?? null,cursor?.id ?? null,cursor?.type ?? null,limit+1]);
    const row = result.rows[0];
    const hasMore = row.transactions.length > limit;
    const page = row.transactions.slice(0,limit);
    const last = page[page.length-1];
    const nextCursor = hasMore ? Buffer.from(JSON.stringify({account:id,start:startDate,end:endDate,direction,id:last.id,type:last.type,date:last.cursor_date,created:last.cursor_created})).toString('base64url') : null;
    await db.query('COMMIT');
    return res.json({account,balance:Number(account.balance),start_date:startDate,end_date:endDate,incoming:row.incoming,outgoing:row.outgoing,has_more:hasMore,next_cursor:nextCursor,transactions:page.map(({cursor_date,cursor_created,...t})=>t)});
  } catch(error) {
    if (db) await db.query('ROLLBACK').catch(console.error);
    return handleFinanceError(res,error);
  } finally { if (db) db.release(); }
});

app.patch('/me', authMiddleware, async (req, res) => {
  const {
    name,
    email,
    phone,
    business_name,
  } = req.body;

  if (!name || !name.trim()) {
    return res.status(400).json({
      message: 'Имя обязательно',
    });
  }

  if (!email || !email.trim()) {
    return res.status(400).json({
      message: 'Email обязателен',
    });
  }

  try {
    const result = await pool.query(
      `
      UPDATE users
      SET
        name = $1,
        email = $2,
        phone = $3,
        business_name = $4,
        updated_at = NOW()
      WHERE id = $5
      RETURNING
        id,
        name,
        phone,
        email,
        business_name
      `,
      [
        name.trim(),
        email.trim(),
        phone?.trim() || null,
        business_name?.trim() || null,
        req.user.id,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'Пользователь не найден',
      });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Failed to update profile:', error);

    res.status(500).json({
      message: 'Не удалось изменить данные аккаунта',
    });
  }
});

// Получение задач пользователя

async function getUserTasks(
  db,
  userId,
  taskId = null,
  orderId = null
) {
  const result = await db.query(
    `
    SELECT
      t.id,
      t.user_id,
      t.title,
      t.status,
      t.deadline,
      t.created_at,
      t.updated_at,

      -- Просроченная задача

      CASE
        WHEN t.status <> 'DONE'
          AND t.deadline IS NOT NULL
          AND t.deadline < NOW()
        THEN true
        ELSE false
      END AS is_overdue,

      -- Дата дедлайна по времени Казахстана

      (
        t.deadline AT TIME ZONE 'Asia/Almaty'
      )::date::text AS deadline_date,

      -- Количество связанных заказов

      linked.orders_count,

      -- Количество активных связанных заказов

      linked.active_orders_count,

      -- Признак общей задачи

      (
        linked.orders_count > 1
      ) AS is_shared,

      -- Связанные заказы

      linked.orders

    FROM tasks t

    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS orders_count,

        (
          COUNT(*) FILTER (
            WHERE o.status IN (
              'ACCEPTED',
              'IN_PROGRESS',
              'AWAITING_PICKUP'
            )
          )
        )::int AS active_orders_count,

        COALESCE(
          json_agg(
            json_build_object(
              'id', o.id,
              'client_id', o.client_id,
              'client_name', c.name,
              'status', o.status,
              'order_date', o.order_date,
              'order_time', o.order_time,
              'total', o.total
            )

            ORDER BY
              o.order_date ASC NULLS LAST,
              o.order_time ASC NULLS LAST,
              o.created_at DESC,
              o.id ASC
          ),
          '[]'::json
        ) AS orders

      FROM task_orders link

      JOIN orders o
        ON o.id = link.order_id
        AND o.user_id = t.user_id

      LEFT JOIN clients c
        ON c.id = o.client_id
        AND c.user_id = o.user_id

      WHERE link.task_id = t.id

    ) linked ON true

    WHERE t.user_id = $1

  AND (
    $2::uuid IS NULL
    OR t.id = $2::uuid
  )

  AND (
    $3::uuid IS NULL

    OR EXISTS (
      SELECT 1

      FROM task_orders filter_link

      JOIN orders filter_order
        ON filter_order.id = filter_link.order_id
        AND filter_order.user_id = t.user_id

      WHERE filter_link.task_id = t.id
        AND filter_link.order_id = $3::uuid
    )
  )

    ORDER BY

      CASE
        WHEN t.status = 'DONE' THEN 1
        ELSE 0
      END ASC,

      t.deadline ASC NULLS LAST,

      t.created_at DESC,

      t.id ASC
    `,
    [userId, taskId, orderId]
  );

  return result.rows;
}

// Получение всех задач

app.get('/tasks', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  try {
    const tasks = await getUserTasks(
      pool,
      userId
    );

    return res.json(tasks);

  } catch (error) {
    console.error(
      'Failed to get tasks:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось загрузить задачи'
    });
  }
});


// Получение отдельной задачи

app.get('/tasks/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  try {
    const tasks = await getUserTasks(
      pool,
      userId,
      id
    );

    if (tasks.length === 0) {
      return res.status(404).json({
        message: 'Задача не найдена'
      });
    }

    return res.json(tasks[0]);

  } catch (error) {
    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор задачи'
      });
    }

    console.error(
      'Failed to get task:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось загрузить задачу'
    });
  }
});
const TASK_STATUSES = [
  'TODO',
  'IN_PROGRESS',
  'DONE'
];

function taskValidationError(message) {
  const error = new Error(message);
  error.status = 400;

  return error;
}


// Проверка названия задачи

function validateTaskTitle(title) {
  if (
    typeof title !== 'string' ||
    !title.trim()
  ) {
    throw taskValidationError(
      'Введите название задачи'
    );
  }

  return title.trim();
}


// Проверка дедлайна

function validateTaskDeadline(deadline) {
  if (
    deadline === undefined ||
    deadline === null ||
    deadline === ''
  ) {
    return null;
  }

  if (typeof deadline !== 'string') {
    throw taskValidationError(
      'Некорректный срок выполнения задачи'
    );
  }

  // Требуем дату и время с указанием часового пояса

  const pattern =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

  if (!pattern.test(deadline)) {
    throw taskValidationError(
      'Некорректный формат срока выполнения задачи'
    );
  }

  // Проверяем календарную дату и время

  validateOrderDateTime(
    deadline.slice(0, 10),
    deadline.slice(11, 19)
  );

  const parsedDeadline = new Date(deadline);

  if (
    Number.isNaN(parsedDeadline.getTime())
  ) {
    throw taskValidationError(
      'Некорректная дата выполнения задачи'
    );
  }

  return parsedDeadline.toISOString();
}


// Проверка идентификаторов связанных заказов

function normalizeTaskOrderIds(orderIds) {
  if (!Array.isArray(orderIds)) {
    throw taskValidationError(
      'Некорректный список связанных заказов'
    );
  }

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (
    orderIds.some(
      (id) =>
        typeof id !== 'string' ||
        !uuidPattern.test(id)
    )
  ) {
    throw taskValidationError(
      'Некорректный идентификатор связанного заказа'
    );
  }

  return [
    ...new Set(
      orderIds.map((id) => id.toLowerCase())
    )
  ].sort();
}


// Проверка доступности связанных заказов

async function validateTaskOrders(
  db,
  userId,
  orderIds,
  existingOrderIds = []
) {
  if (orderIds.length === 0) {
    return [];
  }

  const result = await db.query(
    `
    SELECT
      id,
      status,
      order_date,
      order_time

    FROM orders

    WHERE user_id = $1
      AND id = ANY($2::uuid[])

    ORDER BY id ASC

    FOR UPDATE
    `,
    [userId, orderIds]
  );

  if (
    result.rows.length !== orderIds.length
  ) {
    throw taskValidationError(
      'Один или несколько связанных заказов не найдены'
    );
  }

  const existingIds = new Set(
    existingOrderIds
  );

  for (const order of result.rows) {
    // Существующие исторические связи сохраняем

    if (existingIds.has(order.id)) {
      continue;
    }

    // Новые связи разрешены только
    // с активными заказами

    if (
      !ACTIVE_ORDER_STATUSES.includes(
        order.status
      )
    ) {
      throw taskValidationError(
        'Новые задачи можно связывать только с активными заказами'
      );
    }
  }

  return result.rows;
}


// Сохранение связей задачи с заказами

async function saveTaskOrderLinks(
  db,
  taskId,
  orderIds
) {
  // Удаляем только исключённые связи

  await db.query(
    `
    DELETE FROM task_orders

    WHERE task_id = $1

      AND NOT (
        order_id = ANY($2::uuid[])
      )
    `,
    [taskId, orderIds]
  );

  // Добавляем новые связи

  if (orderIds.length > 0) {
    await db.query(
      `
      INSERT INTO task_orders (
        task_id,
        order_id
      )

      SELECT
        $1::uuid,
        linked.order_id

      FROM unnest(
        $2::uuid[]
      ) AS linked(order_id)

      ON CONFLICT DO NOTHING
      `,
      [taskId, orderIds]
    );
  }
}
// Создание задачи

app.post('/tasks', authMiddleware, async (req, res) => {
  const userId = req.user.id;

  const {
    title,
    deadline,
    order_ids = []
  } = req.body ?? {};

  let client;

  try {
    // 1. Проверяем входные данные

    const normalizedTitle =
      validateTaskTitle(title);

    const normalizedDeadline =
      validateTaskDeadline(deadline);

    const orderIds =
      normalizeTaskOrderIds(order_ids);

    client = await pool.connect();

    await client.query('BEGIN');

    // 2. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    const idempotency = getIdempotencyOptions(req, 201);
    if (idempotency) {
      const replay = await findIdempotentResult(client, userId, idempotency);
      if (replay.found) {
        await client.query('COMMIT');
        return res.status(201).json(replay.body);
      }
    }

    // 3. Проверяем связанные заказы

    await validateTaskOrders(
      client,
      userId,
      orderIds
    );

    // 4. Создаём задачу

    const taskResult = await client.query(
      `
      INSERT INTO tasks (
        id,
        user_id,
        title,
        status,
        deadline
      )

      VALUES (
        gen_random_uuid(),
        $1,
        $2,
        'TODO',
        $3
      )

      RETURNING id
      `,
      [
        userId,
        normalizedTitle,
        normalizedDeadline
      ]
    );

    const taskId = taskResult.rows[0].id;

    // 5. Сохраняем связи с заказами

    await saveTaskOrderLinks(
      client,
      taskId,
      orderIds
    );

    // 6. Получаем полную информацию о задаче

    const tasks = await getUserTasks(
      client,
      userId,
      taskId
    );

    const createdTask = tasks[0];

    // 7. Завершаем транзакцию

    const responseBody = createdTask;
    if (idempotency) {
      await saveIdempotentResult(client, userId, idempotency, responseBody);
    }
    await client.query('COMMIT');
    return res.status(201).json(responseBody);

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.status === 409) {
      return handleFinanceError(res, error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа'
      });
    }

    if (
      error.code === '22007' ||
      error.code === '22008'
    ) {
      return res.status(400).json({
        message: 'Некорректный срок выполнения задачи'
      });
    }

    if (
      error.code === '23503' ||
      error.code === '23514'
    ) {
      return res.status(409).json({
        message: 'Не удалось сохранить связанные данные задачи'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to create task:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось создать задачу'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// Редактирование задачи

app.patch('/tasks/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const {
    title,
    deadline,
    order_ids,
    confirm_shared_task_change = false
  } = req.body ?? {};

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 1. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 2. Получаем существующую задачу

    const taskResult = await client.query(
      `
      SELECT *
      FROM tasks

      WHERE id = $1
        AND user_id = $2

      FOR UPDATE
      `,
      [id, userId]
    );

    if (taskResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Задача не найдена'
      });
    }

    const task = taskResult.rows[0];

    // 3. Проверяем новые данные

    const normalizedTitle =
      title === undefined
        ? task.title
        : validateTaskTitle(title);

    const originalDeadline =
      task.deadline
        ? new Date(task.deadline).toISOString()
        : null;

    const normalizedDeadline =
      deadline === undefined
        ? originalDeadline
        : validateTaskDeadline(deadline);

    // 4. Получаем существующие связи

    const existingLinksResult =
      await client.query(
        `
        SELECT order_id

        FROM task_orders

        WHERE task_id = $1

        ORDER BY order_id ASC
        `,
        [id]
      );

    const existingOrderIds =
      existingLinksResult.rows
        .map((row) => row.order_id)
        .sort();

    // Если order_ids не передан,
    // сохраняем существующие связи

    const orderIds =
      order_ids === undefined
        ? existingOrderIds
        : normalizeTaskOrderIds(order_ids);

    // 5. Проверяем связанные заказы

    await validateTaskOrders(
      client,
      userId,
      orderIds,
      existingOrderIds
    );

    // 6. Определяем изменения

    const titleChanged =
      normalizedTitle !== task.title;

    const deadlineChanged =
      normalizedDeadline !== originalDeadline;

    const linksChanged =
      JSON.stringify(orderIds) !==
      JSON.stringify(existingOrderIds);

    const hasChanges =
      titleChanged ||
      deadlineChanged ||
      linksChanged;

    // 7. Получаем текущую информацию о задаче

    const currentTasks = await getUserTasks(
      client,
      userId,
      id
    );

    const currentTask = currentTasks[0];

    // Если изменений нет,
    // не обновляем updated_at

    if (!hasChanges) {
      await client.query('COMMIT');

      return res.json(currentTask);
    }

    // 8. Проверяем изменение общей задачи

    const isSharedTask =
      existingOrderIds.length > 1 ||
      orderIds.length > 1;

    if (
      isSharedTask &&
      confirm_shared_task_change !== true
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'SHARED_TASK_CHANGE_CONFIRMATION_REQUIRED',

        message:
          'Задача связана с несколькими заказами. Подтвердите изменения',

        task_id: id,

        current_task: currentTask,

        changes: {
          title_changed: titleChanged,

          deadline_changed: deadlineChanged,

          links_changed: linksChanged,

          previous_title: task.title,

          new_title: normalizedTitle,

          previous_deadline: originalDeadline,

          new_deadline: normalizedDeadline,

          previous_order_ids: existingOrderIds,

          new_order_ids: orderIds
        }
      });
    }

    // 9. Обновляем данные задачи

    await client.query(
      `
      UPDATE tasks

      SET
        title = $1,
        deadline = $2,
        updated_at = NOW()

      WHERE id = $3
        AND user_id = $4
      `,
      [
        normalizedTitle,
        normalizedDeadline,
        id,
        userId
      ]
    );

    // 10. Обновляем связи с заказами

    if (linksChanged) {
      await saveTaskOrderLinks(
        client,
        id,
        orderIds
      );
    }

    // 11. Получаем обновлённую задачу

    const updatedTasks =
      await getUserTasks(
        client,
        userId,
        id
      );

    const updatedTask = updatedTasks[0];

    // 12. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      ...updatedTask,

      title_changed: titleChanged,

      deadline_changed: deadlineChanged,

      links_changed: linksChanged
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор задачи или заказа'
      });
    }

    if (
      error.code === '22007' ||
      error.code === '22008'
    ) {
      return res.status(400).json({
        message: 'Некорректный срок выполнения задачи'
      });
    }

    if (
      error.code === '23503' ||
      error.code === '23514'
    ) {
      return res.status(409).json({
        message: 'Не удалось сохранить связанные данные задачи'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to update task:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось изменить задачу'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// Изменение статуса и восстановление задачи

app.patch('/tasks/:id/status', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const {
    status,
    confirm = false,
    expected_updated_at,
    expected_order_ids
  } = req.body ?? {};

  let client;

  try {
    // 1. Проверяем допустимость статуса

    if (!TASK_STATUSES.includes(status)) {
      throw taskValidationError(
        'Недопустимый статус задачи'
      );
    }

    client = await pool.connect();

    await client.query('BEGIN');

    // 2. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 3. Получаем существующую задачу

    const taskResult = await client.query(
      `
      SELECT
        *,
        updated_at::text AS version

      FROM tasks

      WHERE id = $1
        AND user_id = $2

      FOR UPDATE
      `,
      [id, userId]
    );

    if (taskResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Задача не найдена'
      });
    }

    const task = taskResult.rows[0];

    // 4. Получаем полную информацию о задаче

    const currentTasks = await getUserTasks(
      client,
      userId,
      id
    );

    const currentTask = currentTasks[0];

    // 5. Проверяем повторную установку статуса

    if (task.status === status) {
      await client.query('COMMIT');

      return res.json({
        ...currentTask,
        status_changed: false,
        restored: false
      });
    }

    // 6. Определяем тип изменения

    const isRestoring =
      task.status === 'DONE' &&
      status !== 'DONE';

    const isShared =
      currentTask.is_shared;

    const orderIds = currentTask.orders
      .map((order) => order.id)
      .sort();

    // 7. Определяем необходимость подтверждения

    const requiresConfirmation =
      isRestoring || isShared;

    const confirmationPreview = {
      task_id: id,

      task_title: task.title,

      current_status: task.status,

      new_status: status,

      is_restoring: isRestoring,

      is_shared: isShared,

      linked_orders: currentTask.orders,

      linked_orders_count:
        currentTask.orders_count,

      expected_updated_at: task.version,

      expected_order_ids: orderIds,

      order_statuses_preserved: true
    };

    // 8. Запрашиваем подтверждение

    if (
      requiresConfirmation &&
      confirm !== true
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: isRestoring
          ? 'TASK_RESTORE_CONFIRMATION_REQUIRED'
          : 'SHARED_TASK_STATUS_CONFIRMATION_REQUIRED',

        message: isRestoring
          ? 'Подтвердите восстановление задачи'
          : 'Задача связана с несколькими заказами. Подтвердите изменение статуса',

        ...confirmationPreview
      });
    }

    // 9. Проверяем актуальность подтверждения

    if (requiresConfirmation) {
      const ordersUnchanged =
        Array.isArray(expected_order_ids) &&
        expected_order_ids.every(
          (orderId) =>
            typeof orderId === 'string'
        ) &&
        JSON.stringify(
          [...expected_order_ids].sort()
        ) === JSON.stringify(orderIds);

      if (
        expected_updated_at !== task.version ||
        !ordersUnchanged
      ) {
        await client.query('ROLLBACK');

        return res.status(409).json({
          code: 'TASK_STATUS_CHANGED',

          message:
            'Данные задачи изменились. Подтвердите действие повторно',

          ...confirmationPreview
        });
      }
    }

    // 10. Обновляем статус задачи

    await client.query(
      `
      UPDATE tasks

      SET
        status = $1,
        updated_at = NOW()

      WHERE id = $2
        AND user_id = $3
      `,
      [status, id, userId]
    );

    // 11. Получаем обновлённую задачу

    const updatedTasks =
      await getUserTasks(
        client,
        userId,
        id
      );

    const updatedTask = updatedTasks[0];

    // 12. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      ...updatedTask,

      previous_status: task.status,

      status_changed: true,

      restored: isRestoring,

      order_statuses_preserved: true,

      message: isRestoring
        ? 'Задача успешно восстановлена'
        : 'Статус задачи успешно изменён'
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.status === 400) {
      return res.status(400).json({
        message: error.message
      });
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор задачи'
      });
    }

    if (error.code === '23514') {
      return res.status(400).json({
        message: 'Недопустимый статус задачи'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',
        message: 'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to update task status:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось изменить статус задачи'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});
// Безопасное удаление задачи

app.delete('/tasks/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const {
    confirm = false,
    expected_updated_at,
    expected_order_ids
  } = req.body ?? {};

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 1. Блокируем операции пользователя

    await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    // 2. Получаем существующую задачу

    const taskResult = await client.query(
      `
      SELECT
        *,
        updated_at::text AS version

      FROM tasks

      WHERE id = $1
        AND user_id = $2

      FOR UPDATE
      `,
      [id, userId]
    );

    if (taskResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Задача не найдена'
      });
    }

    const task = taskResult.rows[0];

    // 3. Получаем связанные заказы

    const currentTasks = await getUserTasks(
      client,
      userId,
      id
    );

    const currentTask = currentTasks[0];

    const orderIds = currentTask.orders
      .map((order) => order.id)
      .sort();

    // 4. Подготавливаем информацию
    // для подтверждения удаления

    const confirmationPreview = {
      task_id: id,

      title: task.title,

      status: task.status,

      deadline: task.deadline,

      is_shared: currentTask.is_shared,

      linked_orders: currentTask.orders,

      linked_orders_count:
        currentTask.orders_count,

      active_orders_count:
        currentTask.active_orders_count,

      expected_updated_at: task.version,

      expected_order_ids: orderIds,

      orders_preserved: true,

      order_statuses_preserved: true,

      payments_preserved: true
    };

    // 5. Запрашиваем подтверждение

    if (confirm !== true) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'TASK_DELETE_CONFIRMATION_REQUIRED',

        message: currentTask.is_shared
          ? 'Задача связана с несколькими заказами. При удалении она исчезнет из всех связанных заказов'
          : 'Подтвердите удаление задачи',

        ...confirmationPreview
      });
    }

    // 6. Проверяем актуальность подтверждения

    const ordersUnchanged =
      Array.isArray(expected_order_ids) &&
      expected_order_ids.every(
        (orderId) =>
          typeof orderId === 'string'
      ) &&
      JSON.stringify(
        [...expected_order_ids].sort()
      ) === JSON.stringify(orderIds);

    if (
      expected_updated_at !== task.version ||
      !ordersUnchanged
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        code: 'TASK_DELETE_CHANGED',

        message:
          'Данные задачи изменились. Подтвердите удаление повторно',

        ...confirmationPreview
      });
    }

    // 7. Удаляем связи задачи с заказами

    const deletedLinksResult =
      await client.query(
        `
        DELETE FROM task_orders

        WHERE task_id = $1
        `,
        [id]
      );

    // 8. Удаляем саму задачу

    const deletedTaskResult =
      await client.query(
        `
        DELETE FROM tasks

        WHERE id = $1
          AND user_id = $2

        RETURNING id
        `,
        [id, userId]
      );

    if (deletedTaskResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Задача не найдена'
      });
    }

    // 9. Завершаем транзакцию

    await client.query('COMMIT');

    return res.json({
      message: 'Задача успешно удалена',

      deleted_task_id: id,

      removed_order_links_count:
        deletedLinksResult.rowCount,

      preserved_orders:
        currentTask.orders,

      orders_preserved: true,

      order_statuses_preserved: true,

      payments_preserved: true
    });

  } catch (error) {
    if (client) {
      await client.query('ROLLBACK')
        .catch(console.error);
    }

    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор задачи'
      });
    }

    if (error.code === '23503') {
      return res.status(409).json({
        message:
          'Не удалось удалить задачу из-за связанных данных'
      });
    }

    if (
      error.code === '40001' ||
      error.code === '40P01'
    ) {
      return res.status(409).json({
        code: 'CONCURRENT_UPDATE',

        message:
          'Данные изменились. Повторите попытку'
      });
    }

    console.error(
      'Failed to delete task:',
      error
    );

    return res.status(500).json({
      message: 'Не удалось удалить задачу'
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// Получение задач конкретного заказа

app.get('/orders/:id/tasks', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  try {
    // 1. Проверяем принадлежность заказа

    const orderResult = await pool.query(
      `
      SELECT id

      FROM orders

      WHERE id = $1
        AND user_id = $2
      `,
      [id, userId]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json({
        message: 'Заказ не найден'
      });
    }

    // 2. Получаем задачи заказа

    const tasks = await getUserTasks(
      pool,
      userId,
      null,
      id
    );

    return res.json(tasks);

  } catch (error) {
    if (error.code === '22P02') {
      return res.status(400).json({
        message: 'Некорректный идентификатор заказа'
      });
    }

    console.error(
      'Failed to get tasks for order:',
      error
    );

    return res.status(500).json({
      message:
        'Не удалось загрузить задачи заказа'
    });
  }
});

app.post('/register', async (req, res) => {
  try {
    const { name, phone, email, password, business_name } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        message: 'Name, email and password are required'
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users
       (id, name, phone, email, password, business_name)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)
       RETURNING id, name, phone, email, business_name, created_at`,
      [
        name,
        phone || null,
        email,
        passwordHash,
        business_name || null
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: 'Failed to register user'
    });
  }
});


app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        message: 'Email and password are required'
      });
    }

    const result = await pool.query(
      'SELECT id, name, phone, email, password, business_name FROM users WHERE email = $1',
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        message: 'Invalid email or password'
      });
    }

    const user = result.rows[0];

    const passwordMatches = await bcrypt.compare(
      password,
      user.password
    );

    if (!passwordMatches) {
      return res.status(401).json({
        message: 'Invalid email or password'
      });
    }

    const token = jwt.sign(
        { userId: user.id },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
    );

    res.json({
    token,
    user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        business_name: user.business_name
    }
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: 'Login failed'
    });
  }
});

app.listen(PORT, () => {
  console.log(`Komekshi server is running on port ${PORT}`);
});