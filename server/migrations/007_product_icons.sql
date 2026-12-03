
BEGIN;

WITH available_icons AS (
  SELECT ARRAY[
    'bagel',
    'baguette',
    'banana-split',
    'birthday-cake',
    'birthday-cupcake',
    'biscuit',
    'bitten-donut',
    'bitten-popsicle',
    'bread',
    'brownie',
    'bundt-cake',
    'cake-pop',
    'cake-slice',
    'candy-bar',
    'candy',
    'cheesecake',
    'chocolate-bar',
    'chocolate-box',
    'chocolate-strawberry',
    'chocolate-truffle',
    'churro',
    'cinnamon-roll',
    'cookie',
    'creme-brulee',
    'croissant',
    'cupcake',
    'dango',
    'donut',
    'eclair',
    'fortune-cookie',
    'frozen-yogurt',
    'fruit-tart',
    'gingerbread-house',
    'gummy-bear',
    'ice-cream-bar',
    'ice-cream-bowl',
    'ice-cream-cone',
    'ice-cream-sandwich',
    'jello',
    'jelly-beans',
    'layer-cake',
    'lollipop',
    'macaron',
    'mochi',
    'muffin',
    'parfait',
    'pie',
    'popsicle',
    'pretzel',
    'pudding',
    'slice-of-pie',
    'smores',
    'soft-serve',
    'sourdough',
    'sundae',
    'swiss-roll',
    'waffle-cone'
  ]::text[] AS keys
)
UPDATE products
SET
  icon_key = keys[
    1 + FLOOR(
      RANDOM() * CARDINALITY(keys)
    )::int
  ],
  updated_at = NOW()
FROM available_icons
WHERE products.icon_key IS NULL
   OR TRIM(products.icon_key) = '';

COMMIT;

