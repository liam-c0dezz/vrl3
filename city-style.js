// city-style.js — B2: per-region architecture tables (pure data, worker-safe, no DOM, no THREE).
// Colours are sRGB hex strings; city-build.js converts them with the generator's col().

// Wall palettes per region and building kind.
export const PAL = {
  ca: {
    house: ['#f3eadb', '#efe2cc', '#e8dcc6', '#f6efe4', '#e9d6bd', '#dfe2da', '#f1dccb', '#e6e0d2'], // stucco: bone, sand, adobe, sage
    roof: ['#b8583a', '#c46a44', '#a94f36', '#c97a52', '#9a4630'], // mission clay tile
    flat: ['#e8e4dc', '#d8d2c6', '#4a4a4c'],
    deco: ['#efe6d6', '#e8dcc8', '#f2e8dc', '#dcd6cc', '#ead2c0', '#cfd8d4'],
    condo: ['#f1ebe0', '#e4dccd', '#eadfd0', '#d9d6cf', '#efe2d4'],
    shop: ['#efe6d6', '#e2d6c2', '#f4ece0', '#d8cfc0', '#e9d9c6', '#c9d4d2'],
    accent: ['#2f5d50', '#8a3b2e', '#2b4a6a', '#c48a2a', '#6a4a3a', '#1f2a30'],
    tower: ['#c9d3da', '#b4c2cc', '#d2d6d8', '#a9b8c0', '#cfc6b8'],
    brown: ['#a8644a', '#9a5a40', '#b87a5a', '#c4a888', '#8a4a36', '#d8c8a8'],
    classic: ['#cfc4ae', '#b9a888', '#8a4a36', '#a85a40', '#d8d0bc', '#c8b898'],
  },
  sf: { // Miami: pastel Art Deco, white condo towers
    house: ['#fbf3e6', '#f6e3d6', '#e4f0ea', '#f8e2dc', '#e6ecf6', '#fdf2cf', '#f3e8f0'],
    roof: ['#c86a4a', '#d48a62', '#b85c40', '#e8e2d4'],
    flat: ['#f4f2ec', '#e8e6e0'],
    deco: ['#f7c9d3', '#bfe9df', '#cfc3ec', '#ffdcb6', '#fff1c9', '#aedff2', '#f9b8a6', '#fae4eb', '#d4f0c8'],
    condo: ['#f8f6f0', '#f1efe8', '#fbf0e4', '#e9f1f3', '#f6eef2'],
    shop: ['#f7d6dc', '#cdeee4', '#fff0cf', '#e0d6f2', '#fbe2c8', '#d8eef8'],
    accent: ['#ff8fab', '#43b8b0', '#ffb057', '#8f7ad8', '#3a9ad8', '#f25f5c', '#22a090'],
    tower: ['#e8eef2', '#dfe8ee', '#f2f4f4', '#d0e2ea', '#e6eae6'],
    brown: ['#d8b89a', '#c8a080', '#e0c8a8', '#b88a6a'],
    classic: ['#e8dcc8', '#d8ccb4', '#f0e6d4', '#cfc4ae'],
  },
  chi: { // brick 3-flats, greystones, limestone; Loop towers
    house: ['#9a5a42', '#8a4e3a', '#a8664a', '#7c4636', '#b07a5a', '#c8b89c'],
    roof: ['#3e3a38', '#4a4440', '#5a4a40', '#34383c'],
    flat: ['#5a5652', '#6a6660'],
    brown: ['#8e4a36', '#7a4232', '#a4583e', '#b8ac98', '#c4b8a4', '#6e3e30', '#9c6248'], // brick + greystone
    deco: ['#c8b8a0', '#b8a68a', '#d4c8b0'],
    classic: ['#c4b498', '#b8a68a', '#d8ccb4', '#a86a4a', '#9a5a40', '#cfc2a8', '#8a4a36'],
    shop: ['#a86a4a', '#c4b498', '#8a5040', '#d0c4ac', '#9a6a50'],
    accent: ['#1f3a2a', '#6a1f1f', '#20304a', '#2a2a2a', '#7a5a2a'],
    tower: ['#2a3038', '#343c46', '#22282e', '#4a5460', '#7a8690', '#5a6470'],
  },
  ny: { // brownstones, tenements, prewar masonry, glass
    house: ['#9a5a42', '#a8664a', '#c8b89c'],
    roof: ['#3a3634', '#4a4440'],
    flat: ['#5a5652'],
    brown: ['#7a4a36', '#86503c', '#6a3a2c', '#9c5e44', '#5e3a30', '#a8785a', '#8a3c2c', '#b08a6a'],
    deco: ['#c8b8a0', '#d4c8b0', '#b8aa94'],
    classic: ['#cfc4ae', '#b9a888', '#8a4a36', '#a85a40', '#d8d0bc', '#7a4030', '#c8b090', '#9a7a5a'],
    shop: ['#8a4a36', '#cfc4ae', '#6a3a2c', '#b9a888', '#9a6a50'],
    accent: ['#1f2a22', '#5a1a1a', '#1a2440', '#2a2a2a', '#4a3a20'],
    tower: ['#9aaebc', '#7a90a0', '#b0bcc4', '#5a6a78', '#c8ccd0', '#8a9aa8'],
  },
};

// Window cells: [x0, y0, w, h] as fractions of one facade cell (one bay × one floor), measured from the
// cell's top-left (canvas space). Shared by the canvas textures (city-textures.js) and the interior shader.
export const WIN = {
  deco: [0.22, 0.26, 0.56, 0.46],
  condo: [0.06, 0.12, 0.88, 0.72],
  tower: [0.05, 0.14, 0.90, 0.72],
  house: [0.26, 0.24, 0.48, 0.50],
  brick: [0.25, 0.20, 0.50, 0.58],
};
// Facade texture flavour per region and style (city-textures.js reads it).
export const TEX = {
  ca: { deco: 'stucco', condo: 'stucco', tower: 'glass', house: 'stucco', brick: 'brick' },
  sf: { deco: 'deco', condo: 'condo', tower: 'whiteglass', house: 'stucco', brick: 'brick' },
  chi: { deco: 'stone', condo: 'stone', tower: 'steel', house: 'brick', brick: 'brick' },
  ny: { deco: 'stone', condo: 'stone', tower: 'glass', house: 'brick', brick: 'brick' },
};
// Lit fraction of rooms at night per region (30–55 %).
export const LIT = { ca: 0.36, sf: 0.42, chi: 0.46, ny: 0.52 };
export const regionKey = (W) => (W.CA ? 'ca' : W.CHI ? 'chi' : W.NY ? 'ny' : 'sf');
