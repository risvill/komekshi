const PRODUCT_ICON_KEYS = [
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
];

function getRandomProductIcon() {
  const index = Math.floor(
    Math.random() * PRODUCT_ICON_KEYS.length
  );

  return PRODUCT_ICON_KEYS[index];
}

module.exports = {
  PRODUCT_ICON_KEYS,
  getRandomProductIcon
};
