let currentUser = null;

// ── AGMARKNET / DATA.GOV.IN LIVE PRICE API ───────────────────────────────────
// Free key — register at https://data.gov.in/user/register to get your own.
const DATA_GOV_API_KEY       = '579b464db66ec23bdd000001cdd3946e44ce4aad7209ff7b23ac571';
const AGMARKNET_RESOURCE_ID  = '9ef84268-d588-465a-a308-a864a43d0070';
const AGMARKNET_API_BASE     = 'https://api.data.gov.in/resource';

// Fuzzy match: Agmarknet commodity string → ALL_CROPS entry
function matchCropByName(agmarknetName) {
  const n = agmarknetName.toLowerCase().replace(/[()]/g, '').trim();
  // Priority 1: crop name contains the commodity word
  let match = ALL_CROPS.find(c => c.name.toLowerCase().includes(n));
  if (match) return match;
  // Priority 2: commodity contains the first word of the crop name
  match = ALL_CROPS.find(c => {
    const first = c.name.toLowerCase().split(' ')[0];
    return first.length > 3 && n.includes(first);
  });
  return match || null;
}

// Live Agmarknet fetch: district-level first, state-level fallback
async function fetchAgmarknetData(state, district) {
  const base = `${AGMARKNET_API_BASE}/${AGMARKNET_RESOURCE_ID}`;
  const common = { 'api-key': DATA_GOV_API_KEY, format: 'json', limit: '500' };

  const doFetch = async (extra) => {
    const params = new URLSearchParams({ ...common, ...extra });
    const res = await fetch(`${base}?${params}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return json.records || [];
  };

  // Try district level first
  let records = await doFetch({
    'filters[State.keyword]': state,
    'filters[District.keyword]': district,
  });
  // Fallback to state level
  if (records.length === 0) {
    records = await doFetch({ 'filters[State.keyword]': state });
  }
  return records;
}

// Price trend vs. our reference mandi price
function getTrend(livePrice, refPrice) {
  if (!refPrice || refPrice === 0) return null;
  const pct = ((livePrice - refPrice) / refPrice) * 100;
  if (pct > 12)  return { icon: '📈', label: 'Rising',  color: '#10b981', pct: `+${pct.toFixed(0)}%` };
  if (pct < -12) return { icon: '📉', label: 'Falling', color: '#ef4444', pct: `${pct.toFixed(0)}%` };
  return           { icon: '→',  label: 'Stable',  color: '#6b7280', pct: `${pct > 0 ? '+' : ''}${pct.toFixed(0)}%` };
}

// Parse raw records → Map<cropName, livePrice object>
function buildLiveMap(records) {
  const liveMap = new Map();
  records.forEach(rec => {
    const commodity = (rec.Commodity || rec.commodity || '').trim();
    const modalRaw  = parseFloat(rec.Modal_Price  || rec.modal_price  || 0);
    const minRaw    = parseFloat(rec.Min_Price    || rec.min_price    || 0);
    const maxRaw    = parseFloat(rec.Max_Price    || rec.max_price    || 0);
    const market    = rec.Market || rec.market || '';
    const date      = rec.Arrival_Date || rec.arrival_date || '';
    if (!commodity || modalRaw === 0) return;
    // Agmarknet prices are in ₹/quintal → convert to ₹/kg
    const modal = +(modalRaw / 100).toFixed(2);
    const min   = +(minRaw   / 100).toFixed(2);
    const max   = +(maxRaw   / 100).toFixed(2);
    const crop = matchCropByName(commodity);
    if (!crop) return;
    // Keep the highest modal-price entry per crop
    if (!liveMap.has(crop.name) || liveMap.get(crop.name).modal < modal) {
      liveMap.set(crop.name, { modal, min, max, market, date, commodity, cropRef: crop });
    }
  });
  return liveMap;
}

// Initial Setup
document.addEventListener('DOMContentLoaded', async () => {
  const { data: { session } } = await supabaseClient.auth.getSession();

  if (!session) {
    window.location.href = 'index.html';
    return;
  }

  currentUser = session.user;
  document.getElementById('welcomeMsg').textContent = `Welcome back, ${currentUser.email.split('@')[0]}`;

  // Load data
  loadBatches();
  fetchSourcingCalls();
  renderInsights();
  renderStats();
  initCropSelector();   // ← searchable combobox
  initQuantityConverter(); // ← auto kg to tonnes converter
  initAiAdvisor();      // ← AI advisor state/district dropdowns
});

// ── DEMAND SCORING ENGINE — Kharif 2026 ──────────────────────────────────────
// Season: Kharif 2026 (sown Jun-Jul, harvested Sep-Nov)
// High   → Kharif-aligned & export-driven crops/produce
// Medium → Moderate demand; some Kharif relevance or year-round market
// Low    → Off-season / Rabi crops with surplus or limited export interest
//
// Returns { level, icon, tagStyle (inline CSS string), reason }
const CURRENT_SEASON = 'Kharif 2026';

// Canonical demand map — keys are lowercase substrings to match crop names
const KHARIF_DEMAND_MAP = {
  // ── HIGH DEMAND ──
  high: [
    // Kharif staples & export grains
    'rice', 'maize', 'corn',
    // Cash / export crops
    'cotton', 'sugarcane',
    // Spices (high export value, Kharif-grown)
    'chilli', 'turmeric', 'ginger', 'black pepper', 'cardamom',
    // Vegetables (Kharif season, high mandi demand)
    'tomato', 'okra', 'brinjal',          // brinjal is medium per spec — moved below
    // Fruits (tropical, peak season)
    'mango', 'banana', 'papaya',
    // Oilseeds with export push
    'soybean',
  ],
  // ── MEDIUM DEMAND ──
  medium: [
    // Oilseeds
    'groundnut', 'sesame', 'sunflower',
    // Spices / condiments
    'garlic', 'onion', 'vanilla', 'coffee', 'arabica', 'saffron',
    // Vegetables
    'brinjal', 'capsicum', 'bitter gourd', 'bottle gourd', 'ridge gourd',
    // Fruits
    'pomegranate', 'guava', 'watermelon',
    // Pulses with moderate Kharif overlap
    'moong', 'tur', 'arhar',
  ],
  // ── LOW DEMAND ──
  low: [
    // Off-season Rabi grains
    'wheat', 'barley', 'durum wheat',
    // Rabi oilseeds
    'mustard', 'rapeseed', 'linseed',
    // Rabi vegetables
    'peas', 'cabbage', 'cauliflower', 'carrot', 'radish', 'spinach', 'lettuce',
    // Temperate / cold-season fruits
    'apple', 'strawberry', 'pear', 'cherry', 'plum',
  ]
};

function getDemandLevel(cropName) {
  const n = (cropName || '').toLowerCase();
  // Priority: High → Medium → Low (first match wins)
  for (const key of ['high', 'medium', 'low']) {
    if (KHARIF_DEMAND_MAP[key].some(kw => n.includes(kw))) return key;
  }
  // Fallback: use price-premium signal if available (see getDemandInfo)
  return null;
}

function getDemandInfo(cropType, mandiPrice, exportPrice, quantity) {
  const name = (cropType || '').toLowerCase();

  // Season-first lookup
  let level = getDemandLevel(cropType);

  // Fallback: price premium ratio when crop isn't in the map
  if (!level) {
    let premiumPct = 0;
    if (mandiPrice > 0 && exportPrice > mandiPrice) {
      premiumPct = ((exportPrice - mandiPrice) / mandiPrice) * 100;
    }
    const qty = parseFloat(quantity) || 0;
    const isLowSupply = qty > 0 && qty < 1; // < 1 ton treated as scarce
    if (premiumPct >= 80 || (premiumPct >= 50 && isLowSupply)) level = 'high';
    else if (premiumPct >= 35) level = 'medium';
    else level = 'low';
  }

  // Normalise to title case
  const levelTitle = level.charAt(0).toUpperCase() + level.slice(1);

  // Color-coded inline styles (red=High, yellow=Medium, green=Low)
  // Using inline CSS so tags render correctly regardless of Tailwind purging
  const CONFIG = {
    High:   {
      icon: '🔥',
      tagStyle: 'background:#ef4444;color:#fff;',
      dotColor: '#fca5a5',
      reason: `High demand — Kharif 2026 aligned & export-driven`,
      // Tailwind fallback classes kept for any existing usages
      bg: 'bg-red-500', text: 'text-white'
    },
    Medium: {
      icon: '📈',
      tagStyle: 'background:#f59e0b;color:#fff;',
      dotColor: '#fde68a',
      reason: `Medium demand — moderate ${CURRENT_SEASON} market interest`,
      bg: 'bg-amber-400', text: 'text-white'
    },
    Low:    {
      icon: '🌿',
      tagStyle: 'background:#22c55e;color:#fff;',
      dotColor: '#bbf7d0',
      reason: `Low demand — off-season / Rabi crop in ${CURRENT_SEASON}`,
      bg: 'bg-green-500', text: 'text-white'
    },
  };

  return { level: levelTitle, ...CONFIG[levelTitle] };
}

const USER_STATS = {
  totalRevenue: 0.00,
  volumeSupplied: 0.0,
  trustScore: null,
  qualityConsistency: 0,
  onTimeDelivery: 0,
  history: []
};

function renderStats() {
  document.getElementById('statRevenue').textContent = `₹${USER_STATS.totalRevenue.toLocaleString(undefined, {minimumFractionDigits: 2})}`;
  document.getElementById('statVolume').textContent = `${USER_STATS.volumeSupplied.toFixed(1)} Tons`;
  
  if (USER_STATS.isSampleData) {
    document.getElementById('statTrust').innerHTML = `${USER_STATS.trustScore.toFixed(1)} <span class="text-[10px] text-brand-600 font-bold uppercase tracking-widest bg-brand-100 px-2 py-1 rounded-full ml-2 align-middle border border-brand-200">Sample Data</span>`;
  } else {
    document.getElementById('statTrust').textContent = USER_STATS.trustScore ? USER_STATS.trustScore.toFixed(1) : '---';
  }
  
  // Progress Bars
  const qualityBar = document.getElementById('barQuality');
  const deliveryBar = document.getElementById('barDelivery');
  
  if (qualityBar) qualityBar.style.width = `${USER_STATS.qualityConsistency}%`;
  if (deliveryBar) deliveryBar.style.width = `${USER_STATS.onTimeDelivery}%`;
  
  // Update percentages in text if they exist
  const qualityText = qualityBar?.parentElement?.previousElementSibling?.querySelector('span');
  const deliveryText = deliveryBar?.parentElement?.previousElementSibling?.querySelector('span');
  
  const sampleLabel = USER_STATS.isSampleData ? ' <span class="text-[9px] text-brand-600 font-bold uppercase tracking-widest bg-brand-100 px-2 py-0.5 rounded-full ml-2 border border-brand-200 align-middle">Sample</span>' : '';
  
  if (qualityText) qualityText.innerHTML = `${USER_STATS.qualityConsistency}%${sampleLabel}`;
  if (deliveryText) deliveryText.innerHTML = `${USER_STATS.onTimeDelivery}%${sampleLabel}`;
}

function updatePerformanceData(allBatches) {
  const confirmed = allBatches.filter(b => b.status === 'Confirmed');
  
  let revenue = 0;
  let volume = 0;
  
  confirmed.forEach(b => {
    const qty = parseFloat(b.quantity) || 0;
    volume += qty;
    
    // Find price
    const insight = CROP_INSIGHTS.find(c => 
      c.name.toLowerCase().includes(b.crop_type.toLowerCase()) || 
      b.crop_type.toLowerCase().includes(c.name.toLowerCase().split(' ')[0])
    );
    const price = b.price_per_unit > 0 ? b.price_per_unit : (insight ? insight.export : 0);
    revenue += (qty * 1000 * price); // qty is in tons, price is per kg
  });
  
  USER_STATS.totalRevenue = revenue;
  USER_STATS.volumeSupplied = volume;
  
  // Update trust score and consistency if we have confirmed batches
  if (confirmed.length > 0) {
    USER_STATS.trustScore = 4.8; 
    USER_STATS.qualityConsistency = 98;
    USER_STATS.onTimeDelivery = 95;
    USER_STATS.isSampleData = true;
  }
  
  renderStats();
  renderTransactionHistory(confirmed);
}

function renderTransactionHistory(confirmedBatches) {
  const list = document.getElementById('transactionHistoryList');
  if (!list) return;
  
  if (confirmedBatches.length === 0) {
    list.innerHTML = `
      <tr>
        <td colspan="5" class="px-8 py-20 text-center">
          <div class="flex flex-col items-center gap-4 max-w-xs mx-auto">
            <div class="w-16 h-16 bg-brand-50 rounded-full flex items-center justify-center text-3xl">📉</div>
            <p class="text-brand-900 font-bold">No deals completed yet.</p>
            <p class="text-sm text-slate-500 mb-4">Complete your first shipment to see detailed analytics and payment history.</p>
            <button onclick="setView('market')" class="text-brand-600 font-black text-xs uppercase tracking-widest border-b-2 border-brand-600/20 hover:border-brand-600 transition-all pb-1">
              Find First Export Opportunity →
            </button>
          </div>
        </td>
      </tr>
    `;
    return;
  }
  
  list.innerHTML = confirmedBatches.map(b => {
    const date = new Date(b.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const exporterDisplay = b.farmer_id 
      ? `Buyer #${b.farmer_id.substring(0, 4).toUpperCase()}` 
      : 'Verified Exporter';

    return `
      <tr class="border-b border-brand-50 hover:bg-brand-50/30 transition-colors">
        <td class="px-8 py-4 text-sm font-medium text-slate-600">${date}</td>
        <td class="px-8 py-4 text-sm font-bold text-brand-900 font-serif">${b.crop_type}</td>
        <td class="px-8 py-4 text-sm text-slate-500">${exporterDisplay}</td>
        <td class="px-8 py-4 text-sm font-bold text-brand-900">${b.quantity} t</td>
        <td class="px-8 py-4">
          <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
            Confirmed
          </span>
        </td>
      </tr>
    `;
  }).join('');
}

const CROP_INSIGHTS = [
  {
    name: "Byadagi Chilli (Grade A)",
    exporter: "Indo-Global Agri Traders",
    mandi: 180,
    export: 520,
    demand: "High Demand",
    markets: ["Vietnam", "Thailand", "UAE"],
    certs: ["GI Tagged", "Organic"],
    isLimited: false,
    specs: {
      physical: ["Stemless (Deep Red color)", "Length: 10-12cm", "Moisture < 10%", "No broken pieces allowed"],
      chemical: ["APEDA Certified", "Organic NPOP pass", "Phytosanitary Grade A"],
      packing: ["50kg Jute Bags", "Exporter Branding", "Double stitched seal"]
    },
    warehouse: "AgriBridge Hub, Hubballi (Karnataka)",
    payment: "50% on Delivery, 50% after Lab Approval"
  },
  {
    name: "Lakadong Turmeric",
    exporter: "Northeast Premium Spices",
    mandi: 210,
    export: 850,
    demand: "Emerging",
    markets: ["USA", "Germany", "Japan"],
    certs: ["Curcumin Certified", "Organic"],
    isLimited: false,
    specs: {
      physical: ["Curcumin > 7.5%", "Triple washed & polished", "No fingers < 3cm", "Uniform gold texture"],
      chemical: ["Lead-free certificate", "Organic NOP/NPOP", "FSSAI Export Grade"],
      packing: ["25kg Vacuum Sealed Bags", "Corrugated Outer Box", "AgriBridge Secure Seal"]
    },
    warehouse: "AgriBridge Center, Shillong (Meghalaya)",
    payment: "Direct Bank Transfer on Dispatch"
  },
  {
    name: "Alphonso Mangoes",
    exporter: "Konkan Export House",
    mandi: 800,
    export: 2500,
    demand: "Limited Supply",
    markets: ["UK", "Japan", "Singapore"],
    certs: ["Global G.A.P", "Organic"],
    isLimited: true,
    specs: {
      physical: ["Weight: 250-300g per fruit", "Uniform Yellow (No spots)", "Spongy tissue < 1%", "Export Grade maturity"],
      chemical: ["Vapour Heat Treatment (VHT)", "Global G.A.P Registry", "Pesticide Residue Free"],
      packing: ["12 Fruit Corrugated Box", "Foam padding", "Barcode labeled crates"]
    },
    warehouse: "Konkan Warehouse, Ratnagiri (Maharashtra)",
    payment: "100% Letter of Credit (LC) secured"
  }
];

// ── CROP CATALOGUE FOR SELECTOR (Kharif 2026) ────────────────────────────────
// Covers: Grains, Cash Crops, Oilseeds, Spices, Vegetables, Fruits
// Prices in ₹/kg (indicative reference for Kharif 2026 season)
const ALL_CROPS = [
  // ── GRAINS (HIGH demand — Kharif staples) ────────────────────────────────
  { name: 'Rice (Basmati)',            emoji: '🍚',  mandi: 80,   export: 280,  category: 'Grain'      },
  { name: 'Rice (Common)',             emoji: '🍚',  mandi: 22,   export: 58,   category: 'Grain'      },
  { name: 'Maize',                     emoji: '🌽',  mandi: 18,   export: 52,   category: 'Grain'      },
  { name: 'Sorghum (Jowar)',           emoji: '🌾',  mandi: 21,   export: 48,   category: 'Grain'      },
  // ── RABI GRAINS (LOW demand in Kharif) ───────────────────────────────────
  { name: 'Wheat',                     emoji: '🌾',  mandi: 22,   export: 40,   category: 'Grain'      },
  { name: 'Barley',                    emoji: '🌾',  mandi: 18,   export: 35,   category: 'Grain'      },
  { name: 'Durum Wheat',               emoji: '🌾',  mandi: 50,   export: 150,  category: 'Grain'      },
  // ── CASH CROPS (HIGH demand) ──────────────────────────────────────────────
  { name: 'Cotton (Bt)',               emoji: '🌿',  mandi: 65,   export: 180,  category: 'Cash Crop'  },
  { name: 'Sugarcane',                 emoji: '🪹',  mandi: 3,    export: 7,    category: 'Cash Crop'  },
  { name: 'Soybean',                   emoji: '🫘',  mandi: 42,   export: 115,  category: 'Cash Crop'  },
  // ── OILSEEDS ──────────────────────────────────────────────────────────────
  { name: 'Groundnut',                 emoji: '🥜',  mandi: 55,   export: 120,  category: 'Oilseed'    },
  { name: 'Sesame',                    emoji: '🌱',  mandi: 140,  export: 380,  category: 'Oilseed'    },
  { name: 'Sunflower',                 emoji: '🌻',  mandi: 48,   export: 105,  category: 'Oilseed'    },
  { name: 'Mustard',                   emoji: '🌿',  mandi: 55,   export: 90,   category: 'Oilseed'    },
  // ── SPICES (HIGH / MEDIUM demand) ────────────────────────────────────────
  { name: 'Byadagi Chilli (Grade A)',  emoji: '🌶️',  mandi: 180,  export: 520,  category: 'Spice'      },
  { name: "Bird's Eye Chilli",         emoji: '🌶️',  mandi: 160,  export: 490,  category: 'Spice'      },
  { name: 'Lakadong Turmeric',         emoji: '🟡',  mandi: 210,  export: 850,  category: 'Spice'      },
  { name: 'Black Pepper',              emoji: '⚫',  mandi: 300,  export: 920,  category: 'Spice'      },
  { name: 'Ginger',                    emoji: '🫚',  mandi: 90,   export: 260,  category: 'Spice'      },
  { name: 'Garlic',                    emoji: '🧄',  mandi: 60,   export: 130,  category: 'Spice'      },
  { name: 'Cardamom',                  emoji: '🌿',  mandi: 1200, export: 3800, category: 'Spice'      },
  { name: 'Vanilla',                   emoji: '🍦',  mandi: 2500, export: 6000, category: 'Spice'      },
  { name: 'Saffron',                   emoji: '🌸',  mandi: 4000, export: 9500, category: 'Spice'      },
  { name: 'Arabica Coffee',            emoji: '☕',  mandi: 350,  export: 1100, category: 'Beverage'   },
  // ── VEGETABLES — HIGH demand (Kharif season) ──────────────────────────────
  { name: 'Tomato',                    emoji: '🍅',  mandi: 30,   export: 75,   category: 'Vegetable'  },
  { name: 'Okra (Ladies Finger)',      emoji: '🥒',  mandi: 25,   export: 60,   category: 'Vegetable'  },
  { name: 'Chilli (Green)',            emoji: '🌶️',  mandi: 35,   export: 90,   category: 'Vegetable'  },
  // ── VEGETABLES — MEDIUM demand ────────────────────────────────────────────
  { name: 'Brinjal',                   emoji: '🍆',  mandi: 18,   export: 42,   category: 'Vegetable'  },
  { name: 'Capsicum',                  emoji: '🫑',  mandi: 45,   export: 110,  category: 'Vegetable'  },
  { name: 'Onion',                     emoji: '🧅',  mandi: 25,   export: 58,   category: 'Vegetable'  },
  { name: 'Bitter Gourd',              emoji: '🥒',  mandi: 22,   export: 50,   category: 'Vegetable'  },
  { name: 'Ridge Gourd',               emoji: '🥒',  mandi: 15,   export: 35,   category: 'Vegetable'  },
  { name: 'Bottle Gourd',              emoji: '🫙',  mandi: 12,   export: 28,   category: 'Vegetable'  },
  // ── VEGETABLES — LOW demand (Rabi/off-season) ─────────────────────────────
  { name: 'Cabbage',                   emoji: '🥬',  mandi: 10,   export: 20,   category: 'Vegetable'  },
  { name: 'Cauliflower',               emoji: '🥦',  mandi: 15,   export: 30,   category: 'Vegetable'  },
  { name: 'Peas',                      emoji: '🫛',  mandi: 40,   export: 70,   category: 'Vegetable'  },
  { name: 'Carrot',                    emoji: '🥕',  mandi: 20,   export: 45,   category: 'Vegetable'  },
  { name: 'Spinach',                   emoji: '🥬',  mandi: 15,   export: 28,   category: 'Vegetable'  },
  // ── FRUITS — HIGH demand (tropical, peak Kharif) ──────────────────────────
  { name: 'Mango (Alphonso)',          emoji: '🥭',  mandi: 800,  export: 2500, category: 'Fruit'      },
  { name: 'Mango (Kesar)',             emoji: '🥭',  mandi: 550,  export: 1600, category: 'Fruit'      },
  { name: 'Banana',                    emoji: '🍌',  mandi: 20,   export: 55,   category: 'Fruit'      },
  { name: 'Papaya',                    emoji: '🍈',  mandi: 18,   export: 42,   category: 'Fruit'      },
  // ── FRUITS — MEDIUM demand ────────────────────────────────────────────────
  { name: 'Pomegranate',               emoji: '🍎',  mandi: 100,  export: 300,  category: 'Fruit'      },
  { name: 'Guava',                     emoji: '🍏',  mandi: 35,   export: 80,   category: 'Fruit'      },
  { name: 'Watermelon',               emoji: '🍉',  mandi: 12,   export: 28,   category: 'Fruit'      },
  { name: 'Grapes',                    emoji: '🍇',  mandi: 60,   export: 180,  category: 'Fruit'      },
  // ── FRUITS — LOW demand (temperate / off-season) ──────────────────────────
  { name: 'Apple',                     emoji: '🍎',  mandi: 120,  export: 200,  category: 'Fruit'      },
  { name: 'Strawberry',               emoji: '🍓',  mandi: 180,  export: 320,  category: 'Fruit'      },
  { name: 'Pear',                      emoji: '🍐',  mandi: 80,   export: 130,  category: 'Fruit'      },
  // ── PULSES (Kharif) ───────────────────────────────────────────────────────
  { name: 'Tur (Arhar) Dal',           emoji: '🫘',  mandi: 90,   export: 140,  category: 'Pulse'      },
  { name: 'Moong Dal',                 emoji: '🫘',  mandi: 85,   export: 130,  category: 'Pulse'      },
  { name: 'Urad Dal',                  emoji: '🫘',  mandi: 80,   export: 125,  category: 'Pulse'      },
];

// ── SEARCHABLE CROP SELECTOR ──────────────────────────────────────────────────
function initCropSelector() {
  const searchInput  = document.getElementById('cropSearch');
  const hiddenInput  = document.getElementById('cropTypeValue');
  const dropdown     = document.getElementById('cropDropdown');
  const chevron      = document.getElementById('cropChevron');
  const infoPanel    = document.getElementById('cropInfoPanel');

  if (!searchInput) return;

  let activeIndex = -1;
  let isOpen = false;

  function getFiltered(q) {
    const query = q.trim().toLowerCase();
    if (!query) return ALL_CROPS;
    return ALL_CROPS.filter(c => c.name.toLowerCase().includes(query) || c.category.toLowerCase().includes(query));
  }

  function openDropdown(crops) {
    isOpen = true;
    activeIndex = -1;
    chevron.style.transform = 'rotate(180deg)';
    searchInput.classList.add('border-brand-600', 'bg-white');
    searchInput.classList.remove('border-brand-50', 'bg-brand-50/30');

    if (crops.length === 0) {
      dropdown.innerHTML = `
        <li class="px-4 py-4 text-center text-xs text-slate-400 font-medium">No crops found</li>
      `;
    } else {
      // Group by category
      const groups = {};
      crops.forEach(c => { (groups[c.category] = groups[c.category] || []).push(c); });

      dropdown.innerHTML = Object.entries(groups).map(([cat, items]) => `
        <li class="px-4 pt-3 pb-1">
          <span class="text-[9px] font-black uppercase tracking-[0.2em] text-slate-400">${cat}</span>
        </li>
        ${items.map(c => {
          const profit = Math.round(((c.export - c.mandi) / c.mandi) * 100);
          const demand = getDemandInfo(c.name, c.mandi, c.export, null);
          return `
            <li
              class="crop-option px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-brand-50 transition-colors duration-150 rounded-lg mx-1"
              data-name="${c.name}"
              data-mandi="${c.mandi}"
              data-export="${c.export}"
            >
              <div class="flex items-center gap-3">
                <span class="text-xl leading-none">${c.emoji}</span>
                <div>
                  <p class="text-sm font-bold text-slate-900 leading-tight">${c.name}</p>
                  <p class="text-[10px] text-slate-400 font-medium mt-0.5">₹${c.mandi} mandi · ₹${c.export} export</p>
                </div>
              </div>
              <span style="${demand.tagStyle}display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;flex-shrink:0;">
                <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,0.7);"></span>
                ${demand.level}
              </span>
            </li>
          `;
        }).join('')}
      `).join('');
    }

    dropdown.classList.remove('hidden');
    // Attach click handlers
    dropdown.querySelectorAll('.crop-option').forEach(li => {
      li.addEventListener('mousedown', e => {
        e.preventDefault();
        selectCrop(li.dataset.name, parseFloat(li.dataset.mandi), parseFloat(li.dataset.export));
      });
    });
  }

  function closeDropdown() {
    isOpen = false;
    activeIndex = -1;
    chevron.style.transform = 'rotate(0deg)';
    dropdown.classList.add('hidden');
  }

  function selectCrop(name, mandi, exportPrice) {
    searchInput.value = name;
    hiddenInput.value = name;
    hiddenInput.removeAttribute('required'); // value is set, remove block
    searchInput.classList.add('border-brand-600');
    closeDropdown();
    showCropInfoPanel(name, mandi, exportPrice);
  }

  // ── Chevron click → toggle dropdown ────────────────────────────────────────
  // Fires only on the arrow icon so input area remains strictly for typing.
  const selectorWrap = document.getElementById('cropSelectorWrap');
  chevron.addEventListener('mousedown', e => {
    e.preventDefault(); // prevent blur/re-focus race

    if (isOpen) {
      closeDropdown();
      // Return focus so keyboard still works
      searchInput.focus();
    } else {
      // Opening via chevron shows the full list as requested
      openDropdown(ALL_CROPS);
      searchInput.focus();
      // Select all text so the user can overtype immediately if desired
      searchInput.select();
    }
  });

  // ── Live search while typing ─────────────────────────────────────────────
  searchInput.addEventListener('input', () => {
    hiddenInput.value = ''; // invalidate committed value until re-selected
    hideCropInfoPanel();
    openDropdown(getFiltered(searchInput.value));
  });

  // ── Keyboard navigation ──────────────────────────────────────────────────
  searchInput.addEventListener('keydown', e => {
    if (!isOpen) {
      // Any printable key or arrow opens the dropdown
      if (e.key.length === 1 || e.key === 'ArrowDown') {
        openDropdown(getFiltered(searchInput.value));
      }
      return;
    }
    const options = dropdown.querySelectorAll('.crop-option');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(activeIndex + 1, options.length - 1);
      options.forEach((o, i) => o.classList.toggle('bg-brand-50', i === activeIndex));
      if (options[activeIndex]) options[activeIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(activeIndex - 1, 0);
      options.forEach((o, i) => o.classList.toggle('bg-brand-50', i === activeIndex));
      if (options[activeIndex]) options[activeIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && options[activeIndex]) {
        const li = options[activeIndex];
        selectCrop(li.dataset.name, parseFloat(li.dataset.mandi), parseFloat(li.dataset.export));
      }
    } else if (e.key === 'Escape') {
      closeDropdown();
      searchInput.blur();
    }
  });

  // ── Close on outside click ────────────────────────────────────────────────
  document.addEventListener('mousedown', e => {
    if (!selectorWrap.contains(e.target)) {
      closeDropdown();
      // If the user never committed a crop, clear the stale text
      if (!hiddenInput.value) {
        searchInput.value = '';
        hideCropInfoPanel();
      }
    }
  });
}

// ── AUTO CONVERTER FOR BATCH WEIGHT ───────────────────────────────────────────
function initQuantityConverter() {
  const qtyInput = document.getElementById('quantity');
  const unitSelect = document.getElementById('quantityUnit');
  if (!qtyInput || !unitSelect) return;

  function enforceTonnes() {
    let val = parseFloat(qtyInput.value);
    if (isNaN(val)) return;

    if (unitSelect.value === 'kg') {
      // Prevent float precision artifacts (e.g., 0.300000000004) and ensure standard format
      qtyInput.value = parseFloat((val / 1000).toFixed(4)).toString();
      unitSelect.value = 't'; // Snap back to tonnes
    }
  }

  // Convert on blur or immediately when dropdown selection changes to kg
  qtyInput.addEventListener('blur', enforceTonnes);
  unitSelect.addEventListener('change', enforceTonnes);
}

// ── CROP INFO PANEL ───────────────────────────────────────────────────────────
function showCropInfoPanel(name, mandi, exportPrice) {
  const panel = document.getElementById('cropInfoPanel');
  if (!panel) return;

  const profit = Math.round(((exportPrice - mandi) / mandi) * 100);
  const demand = getDemandInfo(name, mandi, exportPrice, null);
  const barWidth = Math.min(profit, 100);

  // Dot color for demand
  const dotColors = { High: '#ef4444', Medium: '#f59e0b', Low: '#10b981' };
  const dotColor = dotColors[demand.level];

  panel.innerHTML = `
    <div class="crop-info-panel flex flex-col sm:flex-row items-stretch gap-4 bg-gradient-to-r from-brand-50 to-white border border-brand-100 rounded-2xl p-5 animate-panel-in">

      <!-- Demand Badge Block -->
      <div class="flex flex-col items-start justify-center gap-1 min-w-[130px]">
        <p class="text-[9px] font-black uppercase tracking-[0.18em] text-slate-400 mb-1">Demand Level</p>
        <span style="${demand.tagStyle}display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:0.08em;">
          <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:rgba(255,255,255,0.75);flex-shrink:0;"></span>
          ${demand.level} Demand
        </span>
        <p class="text-[10px] text-slate-400 mt-1 leading-snug max-w-[140px]">${demand.reason}</p>
        <p style="font-size:9px;color:#94a3b8;margin-top:2px;font-weight:600;">Season: ${CURRENT_SEASON}</p>
      </div>

      <!-- Divider -->
      <div class="hidden sm:block w-px bg-brand-100 self-stretch"></div>

      <!-- Price Block -->
      <div class="flex flex-col justify-center gap-2 flex-1">
        <p class="text-[9px] font-black uppercase tracking-[0.18em] text-slate-400">Price Comparison</p>
        <div class="flex items-center gap-3">
          <div class="text-center">
            <p class="text-[9px] font-bold text-slate-400 uppercase tracking-wide mb-0.5">Mandi</p>
            <p class="text-base font-black text-slate-600">₹${mandi}<span class="text-[10px] font-medium text-slate-400">/kg</span></p>
          </div>
          <div class="flex-1 flex flex-col gap-1">
            <div class="h-2 bg-slate-200 rounded-full overflow-hidden">
              <div class="h-full bg-brand-600 rounded-full transition-all duration-700" style="width:${barWidth}%"></div>
            </div>
            <p class="text-[10px] font-bold text-brand-600 text-center">+${profit}% export premium</p>
          </div>
          <div class="text-center">
            <p class="text-[9px] font-bold text-slate-400 uppercase tracking-wide mb-0.5">Export</p>
            <p class="text-base font-black text-brand-600">₹${exportPrice}<span class="text-[10px] font-medium text-slate-400">/kg</span></p>
          </div>
        </div>
      </div>

      <!-- Divider -->
      <div class="hidden sm:block w-px bg-brand-100 self-stretch"></div>

      <!-- Profit Block -->
      <div class="flex flex-col items-start justify-center gap-1 min-w-[120px]">
        <p class="text-[9px] font-black uppercase tracking-[0.18em] text-slate-400 mb-1">Potential Profit</p>
        <p class="text-2xl font-black font-serif text-brand-600 leading-none">+${profit}%</p>
        <p class="text-[10px] text-slate-400 mt-1">vs mandi selling price</p>
      </div>

    </div>
  `;

  panel.classList.remove('hidden');

  // Trigger animation (add class after paint)
  requestAnimationFrame(() => {
    const el = panel.querySelector('.crop-info-panel');
    if (el) el.style.opacity = '1';
  });
}

function hideCropInfoPanel() {
  const panel = document.getElementById('cropInfoPanel');
  if (panel) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
  }
}

function setView(view) {
  const inventoryView = document.getElementById('inventoryView');
  const exportInsightsView = document.getElementById('exportInsightsView');
  const specsView = document.getElementById('specsView');
  const performanceView = document.getElementById('performanceView');
  const aiAdvisorView = document.getElementById('aiAdvisorView');
  
  const navDash = document.getElementById('nav-dashboard');
  const navMarket = document.getElementById('nav-market');
  const navPerf = document.getElementById('nav-performance');
  const navAiAdvisor = document.getElementById('nav-ai-advisor');

  // Reset Nav Styles
  [navDash, navMarket, navPerf, navAiAdvisor].forEach(el => {
    if (!el) return;
    el.classList.remove('bg-white/10', 'text-white', 'shadow-sm');
    el.classList.add('text-white/70', 'hover:bg-white/5', 'hover:text-white');
  });

  // Hide all views
  [inventoryView, exportInsightsView, specsView, performanceView, aiAdvisorView].forEach(v => {
    if (v) v.classList.add('hidden');
  });

  if (view === 'dashboard') {
    inventoryView.classList.remove('hidden');
    if (navDash) {
      navDash.classList.add('bg-white/10', 'text-white', 'shadow-sm');
      navDash.classList.remove('text-white/70');
    }
  } else if (view === 'market') {
    exportInsightsView.classList.remove('hidden');
    if (navMarket) {
      navMarket.classList.add('bg-white/10', 'text-white', 'shadow-sm');
      navMarket.classList.remove('text-white/70');
    }
  } else if (view === 'specs') {
    specsView.classList.remove('hidden');
    if (navMarket) {
      navMarket.classList.add('bg-white/10', 'text-white', 'shadow-sm');
      navMarket.classList.remove('text-white/70');
    }
  } else if (view === 'performance') {
    performanceView.classList.remove('hidden');
    if (navPerf) {
      navPerf.classList.add('bg-white/10', 'text-white', 'shadow-sm');
      navPerf.classList.remove('text-white/70');
    }
  } else if (view === 'aiAdvisor') {
    aiAdvisorView.classList.remove('hidden');
    if (navAiAdvisor) {
      navAiAdvisor.classList.add('bg-white/10', 'text-white', 'shadow-sm');
      navAiAdvisor.classList.remove('text-white/70');
    }
  }
}

function viewSpecs(index) {
  const crop = CROP_INSIGHTS[index];
  
  document.getElementById('specCropName').textContent = crop.name;
  document.getElementById('specExporterName').textContent = `Sourced by: ${crop.exporter}`;
  document.getElementById('specTargetPrice').textContent = `₹${crop.export}/kg`;
  document.getElementById('specWarehouse').textContent = crop.warehouse;
  document.getElementById('specPayment').textContent = crop.payment;

  // Render Spec Lists
  document.getElementById('specPhysicalList').innerHTML = crop.specs.physical.map(s => `
    <li class="flex items-start gap-2">
      <span class="text-brand-600 mt-1">✓</span>
      <span>${s}</span>
    </li>
  `).join('');

  document.getElementById('specChemicalList').innerHTML = crop.specs.chemical.map(s => `
    <li class="flex items-start gap-2">
      <span class="text-brand-600 mt-1">🔬</span>
      <span>${s}</span>
    </li>
  `).join('');

  document.getElementById('specPackingList').innerHTML = crop.specs.packing.map(s => `
    <li class="flex items-start gap-2">
      <span class="text-brand-600 mt-1">📦</span>
      <span>${s}</span>
    </li>
  `).join('');

  setView('specs');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderInsights() {
  const grid = document.getElementById('insightsGrid');
  grid.innerHTML = CROP_INSIGHTS.map(crop => {
    const profit = Math.round(((crop.export - crop.mandi) / crop.mandi) * 100);
    // Use the shared demand engine (passing null for quantity — price premium is available)
    const demand = getDemandInfo(crop.name, crop.mandi, crop.export, null);

    // Build dot color based on demand level
    const dotColor = demand.level === 'High' ? '#ef4444' : demand.level === 'Medium' ? '#f59e0b' : '#10b981';

    return `
      <div class="bg-white rounded-card p-8 shadow-premium border border-brand-100 hover:border-brand-600/30 transition-all duration-500 group flex flex-col h-full">
        <!-- Card Top: Demand Badge & Certs -->
        <div class="flex justify-between items-start mb-5">
          <span style="${demand.tagStyle}display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;" title="${demand.reason} · ${CURRENT_SEASON}">
            <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:rgba(255,255,255,0.7);flex-shrink:0;"></span>
            ${demand.level} Demand
          </span>
          <div class="flex gap-1">
            ${crop.certs.map(c => `
              <div title="${c}" class="w-6 h-6 rounded-full bg-brand-50 flex items-center justify-center text-[10px]">
                ${c === 'Organic' ? '🌿' : '✅'}
              </div>
            `).join('')}
          </div>
        </div>

        <h3 class="text-2xl font-serif font-bold text-brand-900 mb-4">${crop.name}</h3>

        <!-- Price Comparison Widget -->
        <div class="bg-brand-50/50 rounded-2xl p-5 mb-5">
          <div class="flex justify-between text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">
            <span>Mandi Price</span>
            <span>Export Premium</span>
          </div>
          <div class="flex items-center justify-between gap-4">
            <span class="text-lg font-bold text-slate-500 whitespace-nowrap">₹${crop.mandi}</span>
            <div class="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden relative">
              <div class="absolute left-0 top-0 h-full bg-brand-600 transition-all duration-1000" style="width: ${Math.min(profit, 100)}%"></div>
            </div>
            <span class="text-xl font-black text-brand-600 whitespace-nowrap">₹${crop.export}</span>
          </div>
          <p class="text-[11px] font-bold text-brand-600 mt-2">+${profit}% Potential Premium</p>
        </div>

        <!-- Target Markets — flex-1 pushes button to bottom -->
        <div class="flex-1 mb-6">
          <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Hot Markets</p>
          <div class="flex flex-wrap gap-2">
            ${crop.markets.map(m => `
              <span class="px-3 py-1 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-600">${m}</span>
            `).join('')}
          </div>
        </div>

        <!-- Action Button -->
        <button onclick="viewSpecs(${CROP_INSIGHTS.indexOf(crop)})" class="w-full py-4 bg-brand-900 hover:bg-brand-600 text-white font-bold rounded-2xl transition-all duration-300 shadow-lg shadow-brand-900/10 hover:shadow-brand-600/30 flex items-center justify-center gap-2">
          View Buyer Specs
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/>
          </svg>
        </button>
      </div>
    `;
  }).join('');
}

// Logout handler
async function logout() {
  await supabaseClient.auth.signOut();
  window.location.href = 'index.html';
}

// Add Batch Form Handler
async function handleAddBatch(e) {
  e.preventDefault();

  // Read from the hidden input set by the custom crop selector
  const type = document.getElementById('cropTypeValue').value.trim();
  const quantity = document.getElementById('quantity').value;

  if (!type) {
    // Visually highlight the search field if no crop selected
    const searchEl = document.getElementById('cropSearch');
    if (searchEl) {
      searchEl.classList.add('border-red-400');
      searchEl.placeholder = 'Please select a crop first';
      setTimeout(() => {
        searchEl.classList.remove('border-red-400');
        searchEl.placeholder = 'Search or choose crop...';
      }, 2000);
    }
    return;
  }

  const btn = document.getElementById('submitBatchBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Adding...';

  try {
    const { data, error } = await supabaseClient
      .from('crop_listings')
      .insert([
        {
          farmer_id: currentUser.id,
          crop_type: type,
          quantity: quantity,
          price_per_unit: 0,
          status: 'active'
        }
      ]);

    if (error) {
      if (error.code === '42P01') {
        throw new Error("Supabase table 'crop_listings' not created yet.");
      }
      throw error;
    }

    // Reset form fields and custom combobox state
    e.target.reset();
    const searchEl = document.getElementById('cropSearch');
    const hiddenEl = document.getElementById('cropTypeValue');
    if (searchEl) { searchEl.value = ''; searchEl.classList.remove('border-brand-600'); }
    if (hiddenEl) hiddenEl.value = '';
    hideCropInfoPanel();

    loadBatches(); // Refresh table

  } catch (err) {
    alert("Error adding batch: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

// Load Inventory Table
async function loadBatches() {
  await expireOldRequests(); // Run auto-expiration first
  
  const listEl = document.getElementById('inventoryList');

  try {
    const { data: rawData, error } = await supabaseClient
      .from('crop_listings')
      .select('*')
      .eq('farmer_id', currentUser.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    
    const data = rawData.filter(crop => crop.status !== 'export_req');
    updatePerformanceData(rawData);

    if (data.length === 0) {
      listEl.innerHTML = `<tr><td colspan="6" class="px-6 py-8 text-center text-gray-500">No active batches found. Add your first crop above!</td></tr>`;
      return;
    }

    listEl.innerHTML = data.map(crop => {
      // Mocking some data not present in simple DB schema
      const batchId = "REF-" + crop.id.split('-')[0].toUpperCase();
      let statusColor = 'bg-earth-700';
      let statusText = 'Awaiting';
      
      if (crop.status === 'active') {
        statusColor = 'bg-brand-600';
        statusText = 'Vetted';
      } else if (crop.status === 'Requested' || crop.status === 'Pending Farmer Approval') {
        statusColor = 'bg-blue-500';
        statusText = crop.status === 'Requested' ? 'Requested' : 'Pending Farmer Approval';
      } else if (crop.status === 'Pending') {
        statusColor = 'bg-amber-500';
        statusText = 'Pending';
      } else if (crop.status === 'Confirmed') {
        statusColor = 'bg-emerald-500';
        statusText = 'Confirmed';
      } else if (crop.status === 'Rejected') {
        statusColor = 'bg-red-500';
        statusText = 'Rejected';
      }

      // Demand tag — use price_per_unit as a proxy for mandi price,
      // export price inferred from CROP_INSIGHTS if matched, else rely on crop-type rule
      const insight = CROP_INSIGHTS.find(c =>
        c.name.toLowerCase().includes(crop.crop_type.toLowerCase()) ||
        crop.crop_type.toLowerCase().includes(c.name.toLowerCase().split(' ')[0])
      );
      const mandiRef  = insight ? insight.mandi  : (crop.price_per_unit || 0);
      const exportRef = insight ? insight.export  : 0;
      const demand = getDemandInfo(crop.crop_type, mandiRef, exportRef, crop.quantity);

      // Supply Chain Stepper Logic
      const isQualityDone = ['active', 'Requested', 'Pending', 'Confirmed', 'Pending Farmer Approval'].includes(crop.status);
      const isMarketDone = crop.status === 'Confirmed';

      const stages = [
        { label: 'Harvest', done: true },
        { label: 'Quality', done: isQualityDone },
        { label: 'Market', done: isMarketDone }
      ];

      return `
        <tr class="group hover:bg-brand-50/50 transition-colors duration-200">
          <td class="px-8 py-5 whitespace-nowrap">
            <div class="flex items-center">
              <div class="h-8 w-1 rounded-full ${statusColor} mr-4 opacity-50"></div>
              <span class="text-xs font-bold font-mono text-slate-400 tracking-tighter">${batchId}</span>
            </div>
          </td>
          <td class="px-8 py-5 whitespace-nowrap">
            <span class="text-sm font-serif font-bold text-brand-900 tracking-tight">${crop.crop_type}</span>
          </td>
          <td class="px-8 py-5 whitespace-nowrap">
            <span class="text-sm font-medium text-slate-600">${crop.quantity} t</span>
          </td>
          <td class="px-8 py-5 whitespace-nowrap">
            <span
              style="${demand.tagStyle}display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:0.08em;"
              title="${demand.reason} · ${CURRENT_SEASON}">
              ${demand.icon} ${demand.level}
            </span>
          </td>
          <td class="px-8 py-5 whitespace-nowrap">
            <div class="flex items-center space-x-2">
              <div class="h-2 w-2 rounded-full ${statusColor} shadow-sm"></div>
              <span class="text-[10px] font-bold text-slate-500 uppercase tracking-widest">${statusText}</span>
            </div>
          </td>
          <td class="px-8 py-5 whitespace-nowrap">
            ${(crop.status === 'Requested' || crop.status === 'Pending Farmer Approval') ? `
              <div class="flex items-center space-x-2">
                <button onclick="acceptBatch('${crop.id}')" class="px-3 py-1 bg-emerald-500 hover:bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider rounded-lg shadow-sm transition-all">Accept</button>
                <button onclick="rejectBatch('${crop.id}')" class="px-3 py-1 bg-red-500 hover:bg-red-600 text-white text-[10px] font-bold uppercase tracking-wider rounded-lg shadow-sm transition-all">Reject</button>
              </div>
            ` : `
            <!-- Organic Stepper and Cancel -->
            <div class="flex items-center space-x-6">
              <div class="flex items-center space-x-0">
                ${stages.map((s, i) => `
                  <div class="flex items-center">
                    <div class="flex flex-col items-center">
                      <div class="h-2.5 w-2.5 rounded-full ${s.done ? 'bg-brand-600 shadow-sm shadow-brand-600/30' : 'border-2 border-brand-100 bg-white'}"></div>
                      <span class="text-[9px] mt-2 font-bold ${s.done ? 'text-brand-600' : 'text-brand-200'} uppercase tracking-tight">${s.label}</span>
                    </div>
                    ${i < stages.length - 1 ? `<div class="w-10 h-[2px] -mt-5 mx-1 rounded-full ${stages[i+1].done ? 'bg-brand-600' : 'bg-brand-100'}"></div>` : ''}
                  </div>
                `).join('')}
              </div>
              ${(crop.status === 'active' || crop.status === 'Available') ? `
                <button onclick="cancelBatch('${crop.id}')" class="px-3 py-1 bg-slate-100 hover:bg-red-500 text-slate-500 hover:text-white text-[10px] font-bold uppercase tracking-wider rounded-lg shadow-sm transition-all">Cancel</button>
              ` : ''}
            </div>
            `}
          </td>
        </tr>
      `;
    }).join('');

  } catch (err) {
    listEl.innerHTML = `<tr><td colspan="6" class="px-6 py-8 text-center text-red-500">Error: ${err.message}</td></tr>`;
  }
}

async function acceptBatch(id) {
  try {
    const { error: updateError } = await supabaseClient
      .from('crop_listings')
      .update({ status: 'Confirmed' })
      .eq('id', id);

    if (updateError) {
      if (updateError.message && updateError.message.includes('updated_at')) {
        const { data: item } = await supabaseClient.from('crop_listings').select('*').eq('id', id).single();
        if (item) {
          item.status = 'Confirmed';
          const { error: delError } = await supabaseClient.from('crop_listings').delete().eq('id', id);
          if (delError) throw delError;
          const { error: insError } = await supabaseClient.from('crop_listings').insert(item);
          if (insError) throw insError;
        } else {
          throw updateError;
        }
      } else {
        throw updateError;
      }
    }
    
    loadBatches();
  } catch (err) {
    alert("Error accepting batch: " + err.message);
  }
}

async function rejectBatch(id) {
  try {
    const { error: updateError } = await supabaseClient
      .from('crop_listings')
      .update({ status: 'active' })
      .eq('id', id);

    if (updateError) {
      if (updateError.message && updateError.message.includes('updated_at')) {
        const { data: item } = await supabaseClient.from('crop_listings').select('*').eq('id', id).single();
        if (item) {
          item.status = 'active';
          const { error: delError } = await supabaseClient.from('crop_listings').delete().eq('id', id);
          if (delError) throw delError;
          const { error: insError } = await supabaseClient.from('crop_listings').insert(item);
          if (insError) throw insError;
        } else {
          throw updateError;
        }
      } else {
        throw updateError;
      }
    }
    
    loadBatches();
  } catch (err) {
    alert("Error rejecting batch: " + err.message);
  }
}

async function cancelBatch(id) {
  if (!confirm("Are you sure you want to cancel and remove this batch?")) return;
  try {
    const { error } = await supabaseClient
      .from('crop_listings')
      .delete()
      .eq('id', id);

    if (error) throw error;
    
    loadBatches();
  } catch (err) {
    alert("Error cancelling batch: " + err.message);
  }
}

async function expireOldRequests() {
  // Expiry logic temporarily removed.
  // TODO: Add an 'updated_at' or 'requested_at' timestamp column to crop_listings 
  // that gets set when the exporter locks a batch, and compare against that instead 
  // of 'created_at', which incorrectly expires batches listed > 24 hours ago.
  return;
}

async function fetchSourcingCalls() {
  try {
    const { data, error } = await supabaseClient
      .from('crop_listings')
      .select('*')
      .eq('status', 'export_req')
      .order('created_at', { ascending: false });

    if (error) throw error;
    
    // Map data to match what renderSourcingCalls expects
    const formattedData = data.map(req => ({
      id: req.id,
      crop: req.crop_type.split('|')[0],
      expiry: req.crop_type.split('|')[1] || 'N/A',
      quantity: req.quantity,
      price: req.price_per_unit
    }));
    
    renderSourcingCalls(formattedData);
  } catch(err) {
    console.error("Error fetching sourcing calls:", err);
  }
}

function renderSourcingCalls(calls) {
  const section = document.getElementById('sourcingCallsSection');
  if (!section) return;

  if (!calls || calls.length === 0) {
    section.classList.add('hidden');
    section.innerHTML = '';
    return;
  }

  section.classList.remove('hidden');
  section.classList.add('grid');
  
  section.innerHTML = calls.map(call => {
    const insight = CROP_INSIGHTS.find(c =>
      c.name.toLowerCase().includes(call.crop.toLowerCase()) ||
      call.crop.toLowerCase().includes(c.name.toLowerCase().split(' ')[0])
    );
    const mandiRef = insight ? insight.mandi : 0;
    const exportRef = call.price;
    const demand = getDemandInfo(call.crop, mandiRef, exportRef, call.quantity);

    return `
      <div class="bg-white rounded-card p-8 shadow-premium border border-brand-100 hover:border-brand-600/30 transition-all duration-500 group flex flex-col h-full animate-panel-in relative">
        
        <!-- Live Request Banner (absolute) -->
        <div class="absolute -top-3 right-6 bg-brand-600 text-white text-[9px] font-black uppercase tracking-widest px-3 py-1 rounded-full shadow-lg shadow-brand-600/40">
          Live Request
        </div>

        <!-- Card Top: Demand Badge & Certs -->
        <div class="flex justify-between items-start mb-5 mt-2">
          <span style="${demand.tagStyle}display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;" title="${demand.reason} · ${CURRENT_SEASON}">
            <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:rgba(255,255,255,0.7);flex-shrink:0;"></span>
            ${demand.level} DEMAND
          </span>
          <div class="flex gap-1">
            <div class="w-6 h-6 rounded-full bg-brand-50 flex items-center justify-center text-[10px]">✅</div>
            <div class="w-6 h-6 rounded-full bg-brand-50 flex items-center justify-center text-[10px]">🌿</div>
          </div>
        </div>

        <h3 class="text-2xl font-serif font-bold text-brand-900 mb-4">${call.crop}</h3>

        <!-- Price Comparison Widget -->
        <div class="bg-brand-50/50 rounded-2xl p-5 mb-5">
          <div class="flex justify-between text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">
            <span>Target Price</span>
            <span>Target Quantity</span>
          </div>
          <div class="flex items-center justify-between gap-4">
            <span class="text-lg font-bold text-slate-500 whitespace-nowrap">₹${call.price}</span>
            <div class="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden relative">
              <div class="absolute left-0 top-0 h-full bg-brand-600 transition-all duration-1000" style="width: 100%"></div>
            </div>
            <span class="text-xl font-black text-brand-600 whitespace-nowrap">${call.quantity} t</span>
          </div>
          <p class="text-[11px] font-bold text-brand-600 mt-2">Valid until: ${call.expiry}</p>
        </div>

        <!-- Target Markets / Exporter -->
        <div class="flex-1 mb-6">
          <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Posted By</p>
          <div class="flex flex-wrap gap-2">
            <span class="px-3 py-1 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-600">Verified Exporter</span>
          </div>
        </div>

        <!-- Action Button -->
        <button onclick="openFulfillModal('${call.crop}', ${call.quantity}, ${call.price}, '${call.expiry}', '${call.id}')" class="w-full py-4 bg-brand-900 hover:bg-brand-600 text-white font-bold rounded-2xl transition-all duration-300 shadow-lg shadow-brand-900/10 hover:shadow-brand-600/30 flex items-center justify-center gap-2">
          Fulfill Requirement <span class="font-normal">→</span>
        </button>
      </div>
    `;
  }).join('');
}

// ── AI ADVISOR SYSTEM ────────────────────────────────────────────────────────

// ── State → Districts map (major Indian agricultural states) ─────────────────
const STATE_DISTRICT_MAP = {
  'Andhra Pradesh': ['Guntur','Krishna','Kurnool','Nellore','East Godavari','West Godavari','Srikakulam','Vizianagaram','Visakhapatnam','Prakasam','Kadapa','Chittoor','Anantapur'],
  'Assam': ['Kamrup','Dibrugarh','Jorhat','Sibsagar','Nagaon','Lakhimpur','Dhubri','Barpeta','Sonitpur','Goalpara'],
  'Bihar': ['Patna','Gaya','Muzaffarpur','Darbhanga','Bhagalpur','Saran','Vaishali','East Champaran','West Champaran','Rohtas'],
  'Chhattisgarh': ['Raipur','Bilaspur','Durg','Rajnandgaon','Raigarh','Surguja','Bastar','Korba','Janjgir-Champa'],
  'Goa': ['North Goa','South Goa'],
  'Gujarat': ['Ahmedabad','Surat','Vadodara','Rajkot','Bhavnagar','Junagadh','Amreli','Anand','Kaira','Kheda','Gandhinagar','Patan','Mehsana'],
  'Haryana': ['Ambala','Bhiwani','Faridabad','Fatehabad','Gurugram','Hisar','Jhajjar','Jind','Kaithal','Karnal','Kurukshetra','Mahendragarh','Nuh','Palwal','Panchkula','Panipat','Rewari','Rohtak','Sirsa','Sonipat','Yamunanagar'],
  'Himachal Pradesh': ['Shimla','Kullu','Mandi','Kangra','Solan','Sirmaur','Una','Bilaspur','Hamirpur','Chamba','Kinnaur','Lahaul and Spiti'],
  'Jharkhand': ['Ranchi','Dhanbad','Bokaro','Jamshedpur','Hazaribag','Giridih','Dumka','Deoghar'],
  'Karnataka': ['Bengaluru Urban','Mysuru','Hubli-Dharwad','Belagavi','Kalaburagi','Shivamogga','Mandya','Hassan','Tumkur','Chikkamagaluru','Kodagu','Udupi','Dakshina Kannada','Uttara Kannada'],
  'Kerala': ['Thiruvananthapuram','Kollam','Alappuzha','Pathanamthitta','Kottayam','Idukki','Ernakulam','Thrissur','Palakkad','Malappuram','Kozhikode','Wayanad','Kannur','Kasaragod'],
  'Madhya Pradesh': ['Bhopal','Indore','Jabalpur','Gwalior','Ujjain','Sagar','Satna','Rewa','Ratlam','Dewas','Chhindwara','Balaghat'],
  'Maharashtra': ['Mumbai','Pune','Nagpur','Nashik','Aurangabad','Solapur','Amravati','Kolhapur','Jalgaon','Sangli','Satara','Ratnagiri','Sindhudurg','Ahmednagar'],
  'Manipur': ['Imphal West','Imphal East','Thoubal','Bishnupur','Churachandpur'],
  'Meghalaya': ['East Khasi Hills','West Khasi Hills','Ri Bhoi','East Jaintia Hills','West Jaintia Hills','East Garo Hills','West Garo Hills','South Garo Hills'],
  'Odisha': ['Khordha','Cuttack','Ganjam','Sundargarh','Sambalpur','Balasore','Bhadrak','Kendrapara','Koraput','Rayagada'],
  'Punjab': ['Ludhiana','Amritsar','Jalandhar','Patiala','Bathinda','Gurdaspur','Firozpur','Moga','Sangrur','Fatehgarh Sahib','Hoshiarpur','Rupnagar'],
  'Rajasthan': ['Jaipur','Jodhpur','Udaipur','Kota','Bikaner','Ajmer','Alwar','Bharatpur','Bhilwara','Sikar','Chittorgarh','Barmer','Jaisalmer'],
  'Tamil Nadu': ['Chennai','Coimbatore','Madurai','Tiruchirappalli','Salem','Tirunelveli','Erode','Vellore','Thoothukudi','Dindigul','Thanjavur','Tiruvarur','Nagapattinam','Nilgiris','Dharmapuri','Krishnagiri'],
  'Telangana': ['Hyderabad','Rangareddy','Medchal','Karimnagar','Warangal','Nizamabad','Khammam','Nalgonda','Mahbubnagar','Adilabad'],
  'Uttar Pradesh': ['Lucknow','Kanpur','Agra','Varanasi','Meerut','Allahabad','Bareilly','Moradabad','Aligarh','Gorakhpur','Mathura','Muzaffarnagar','Saharanpur','Bulandshahr','Jhansi'],
  'Uttarakhand': ['Dehradun','Haridwar','Nainital','Almora','Pauri Garhwal','Tehri Garhwal','Chamoli','Bageshwar','Pithoragarh','Uttarkashi','Champawat','Rudraprayag'],
  'West Bengal': ['Kolkata','Hooghly','Howrah','Burdwan','Nadia','Murshidabad','Malda','Darjeeling','Jalpaiguri','Bankura','Purulia','Midnapore East','Midnapore West','North 24 Parganas','South 24 Parganas'],
};

// ── State → soil/climate profile → crops suited ──────────────────────────────
// Each state entry defines:
//   localCrops  : crop name substrings grown primarily for domestic mandis
//   exportCrops : crop name substrings with strong international buyer interest
const STATE_CROP_PROFILE = {
  'Andhra Pradesh':   { localCrops: ['Rice','Chilli','Onion','Tobacco','Groundnut','Brinjal'],               exportCrops: ['Byadagi Chilli','Rice (Basmati)','Chilli','Turmeric','Sesame','Okra'] },
  'Assam':            { localCrops: ['Rice (Common)','Mustard','Jute','Tea'],                                 exportCrops: ['Arabica Coffee','Ginger','Turmeric','Banana'] },
  'Bihar':            { localCrops: ['Wheat','Rice (Common)','Maize','Tur (Arhar) Dal','Onion'],              exportCrops: ['Mango (Alphonso)','Litchi','Maize','Potato'] },
  'Chhattisgarh':     { localCrops: ['Rice (Common)','Maize','Groundnut','Soybean'],                         exportCrops: ['Sesame','Soybean','Rice (Basmati)'] },
  'Gujarat':          { localCrops: ['Cotton (Bt)','Groundnut','Tobacco','Sesame','Onion'],                  exportCrops: ['Cotton (Bt)','Sesame','Castor','Groundnut','Pomegranate','Mango (Kesar)'] },
  'Haryana':          { localCrops: ['Wheat','Rice (Basmati)','Sugarcane','Mustard'],                        exportCrops: ['Rice (Basmati)','Wheat','Cotton (Bt)','Mustard'] },
  'Himachal Pradesh': { localCrops: ['Apple','Pear','Strawberry','Wheat','Garlic'],                          exportCrops: ['Apple','Strawberry','Saffron','Ginger'] },
  'Jharkhand':        { localCrops: ['Rice (Common)','Maize','Tur (Arhar) Dal','Wheat'],                    exportCrops: ['Sesame','Soybean'] },
  'Karnataka':        { localCrops: ['Rice (Common)','Maize','Ragi','Sugarcane','Onion','Tomato'],           exportCrops: ['Arabica Coffee','Byadagi Chilli (Grade A)','Cardamom','Vanilla','Black Pepper','Sandalwood'] },
  'Kerala':           { localCrops: ['Rice (Common)','Coconut','Banana','Tapioca'],                          exportCrops: ['Black Pepper','Cardamom','Vanilla','Arabica Coffee','Ginger','Turmeric'] },
  'Madhya Pradesh':   { localCrops: ['Wheat','Soybean','Maize','Tur (Arhar) Dal','Groundnut'],               exportCrops: ['Soybean','Wheat','Garlic','Onion','Sesame'] },
  'Maharashtra':      { localCrops: ['Sugarcane','Cotton (Bt)','Onion','Tomato','Grapes'],                  exportCrops: ['Mango (Alphonso)','Grapes','Pomegranate','Onion','Soybean','Cotton (Bt)'] },
  'Meghalaya':        { localCrops: ['Rice (Common)','Maize','Ginger','Potato'],                             exportCrops: ['Lakadong Turmeric','Ginger','Cardamom'] },
  'Odisha':           { localCrops: ['Rice (Common)','Groundnut','Tur (Arhar) Dal','Maize'],                exportCrops: ['Sesame','Groundnut','Rice (Basmati)'] },
  'Punjab':           { localCrops: ['Wheat','Rice (Basmati)','Maize','Sugarcane'],                         exportCrops: ['Rice (Basmati)','Wheat','Cotton (Bt)','Maize'] },
  'Rajasthan':        { localCrops: ['Wheat','Barley','Mustard','Moong Dal','Groundnut'],                   exportCrops: ['Mustard','Sesame','Moong Dal','Garlic','Cumin'] },
  'Tamil Nadu':       { localCrops: ['Rice (Common)','Sugarcane','Cotton (Bt)','Groundnut','Banana'],       exportCrops: ['Arabica Coffee','Sesame','Mango (Alphonso)','Turmeric','Okra (Ladies Finger)'] },
  'Telangana':        { localCrops: ['Rice (Common)','Cotton (Bt)','Maize','Groundnut','Chilli (Green)'],   exportCrops: ['Byadagi Chilli (Grade A)','Turmeric','Sesame','Cotton (Bt)','Mango (Kesar)'] },
  'Uttar Pradesh':    { localCrops: ['Wheat','Sugarcane','Rice (Common)','Potato','Onion'],                 exportCrops: ['Rice (Basmati)','Wheat','Potato','Mango (Alphonso)','Moong Dal'] },
  'Uttarakhand':      { localCrops: ['Wheat','Rice (Common)','Soybean','Maize','Apple'],                    exportCrops: ['Saffron','Apple','Ginger','Cardamom'] },
  'West Bengal':      { localCrops: ['Rice (Common)','Jute','Potato','Mustard','Tea'],                      exportCrops: ['Mango (Alphonso)','Banana','Pineapple','Ginger','Sesame'] },
};

// ── Season helper ─────────────────────────────────────────────────────────────
function getSeasonInfo(monthIndex) {
  if (monthIndex >= 5 && monthIndex <= 9)  return { season: 'Kharif',  tag: '🌧️ Monsoon Sowing',  emoji: '🌧️',  color: '#2563eb' };
  if (monthIndex >= 2 && monthIndex <= 4)  return { season: 'Zaid',    tag: '☀️ Summer Sowing',   emoji: '☀️',  color: '#d97706' };
  return                                          { season: 'Rabi',    tag: '❄️ Winter Sowing',   emoji: '❄️',  color: '#0891b2' };
}

// ── Kharif / Rabi / Zaid crop filter ─────────────────────────────────────────
const SEASON_CROP_FILTERS = {
  Kharif: c => c.name.includes('Rice') || c.name.includes('Cotton') || c.name.includes('Soybean') ||
               c.name.includes('Maize') || c.name.includes('Chilli') || c.name.includes('Turmeric') ||
               c.name.includes('Ginger') || c.name.includes('Tomato') || c.name.includes('Okra') ||
               c.name.includes('Mango') || c.name.includes('Banana') || c.name.includes('Papaya') ||
               c.name.includes('Groundnut') || c.name.includes('Sesame') || c.category === 'Spice',
  Zaid:   c => c.name.includes('Watermelon') || c.name.includes('Gourd') || c.name.includes('Cucumber') ||
               c.category === 'Fruit' || c.name.includes('Sesame') || c.name.includes('Groundnut'),
  Rabi:   c => c.name.includes('Wheat') || c.name.includes('Mustard') || c.name.includes('Barley') ||
               c.name.includes('Peas') || c.name.includes('Carrot') || c.name.includes('Spinach') ||
               c.name.includes('Garlic') || c.name.includes('Onion') || c.name.includes('Potato') ||
               c.name.includes('Moong') || c.name.includes('Tur') || c.category === 'Fruit',
};

function initAiAdvisor() {
  const stateSelect = document.getElementById('advisorState');
  if (!stateSelect) return;
  Object.keys(STATE_DISTRICT_MAP).sort().forEach(s => {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    stateSelect.appendChild(opt);
  });
}

function populateAdvisorDistricts() {
  const state = document.getElementById('advisorState').value;
  const districtSelect = document.getElementById('advisorDistrict');
  districtSelect.innerHTML = '';
  if (!state || !STATE_DISTRICT_MAP[state]) {
    districtSelect.innerHTML = '<option value="">— Select State First —</option>';
    return;
  }
  districtSelect.innerHTML = '<option value="">— Select District —</option>' +
    STATE_DISTRICT_MAP[state].map(d => `<option value="${d}">${d}</option>`).join('');
}

async function runAdvisor() {
  const monthVal    = document.getElementById('advisorMonth').value;
  const stateVal    = document.getElementById('advisorState').value;
  const districtVal = document.getElementById('advisorDistrict').value;

  if (monthVal === '' || !stateVal || !districtVal) {
    const btn = document.getElementById('generateAdvisorBtn');
    btn.classList.add('animate-bounce');
    setTimeout(() => btn.classList.remove('animate-bounce'), 600);
    const prev = btn.innerHTML;
    btn.textContent = '⚠ Please fill all fields';
    setTimeout(() => { btn.innerHTML = prev; }, 2000);
    return;
  }

  const btn        = document.getElementById('generateAdvisorBtn');
  const loadingDiv = document.getElementById('advisorLoading');
  const resultsDiv = document.getElementById('advisorResults');
  const emptyDiv   = document.getElementById('advisorEmptyState');
  const stepText   = document.getElementById('loadingStepText');

  // UI: show loading, hide results
  btn.disabled = true;
  btn.innerHTML = '<span style="display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,.3);border-top-color:#fff;border-radius:50%;animation:spin 0.7s linear infinite;margin-right:8px;"></span>Fetching Live Data…';
  loadingDiv.classList.remove('hidden');
  resultsDiv.classList.add('hidden');
  emptyDiv.classList.add('hidden');

  // Add spin keyframe once
  if (!document.getElementById('spinStyle')) {
    const s = document.createElement('style');
    s.id = 'spinStyle';
    s.textContent = '@keyframes spin{to{transform:rotate(360deg)}}';
    document.head.appendChild(s);
  }

  let liveMap   = new Map();
  let liveCount = 0;

  try {
    if (stepText) stepText.textContent = 'Fetching live mandi prices from Agmarknet…';
    const records = await fetchAgmarknetData(stateVal, districtVal);
    liveCount = records.length;
    if (stepText) stepText.textContent = `Analysing ${liveCount} price records…`;
    liveMap = buildLiveMap(records);
  } catch (err) {
    console.warn('Agmarknet API unavailable, using reference data:', err.message);
  } finally {
    loadingDiv.classList.add('hidden');
    btn.disabled = false;
    btn.innerHTML = `<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/></svg> Generate Recommendations`;
  }

  generateLocationRecommendations(parseInt(monthVal), stateVal, districtVal, liveMap, liveCount);
}

function generateLocationRecommendations(monthIndex, state, district, liveMap = new Map(), liveCount = 0) {
  const seasonInfo   = getSeasonInfo(monthIndex);
  const profile      = STATE_CROP_PROFILE[state] || { localCrops: [], exportCrops: [] };
  const seasonFilter = SEASON_CROP_FILTERS[seasonInfo.season] || (() => true);
  const MONTH_NAMES  = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  // Helper: effective profit % using live price if available, else static mandi
  const effectiveProfit = (crop) => {
    const live = liveMap.get(crop.name);
    const base = live ? live.modal : crop.mandi;
    return (crop.export - base) / (base || 1);
  };

  // LOCAL picks — match state profile + season, sort by live profitability
  let localPicks = ALL_CROPS
    .filter(seasonFilter)
    .filter(c => profile.localCrops.some(lc => c.name.toLowerCase().includes(lc.toLowerCase())))
    .sort((a, b) => effectiveProfit(b) - effectiveProfit(a))
    .slice(0, 6);
  if (localPicks.length < 2)
    localPicks = ALL_CROPS.filter(seasonFilter).sort((a, b) => effectiveProfit(b) - effectiveProfit(a)).slice(0, 6);

  // GLOBAL picks — export-profile crops, sorted by export premium
  let globalPicks = ALL_CROPS
    .filter(seasonFilter)
    .filter(c => profile.exportCrops.some(ec => c.name.toLowerCase().includes(ec.toLowerCase())))
    .sort((a, b) => effectiveProfit(b) - effectiveProfit(a))
    .slice(0, 6);
  if (globalPicks.length < 2)
    globalPicks = ALL_CROPS.filter(seasonFilter).sort((a, b) => effectiveProfit(b) - effectiveProfit(a)).slice(0, 6);

  // Banner
  const liveHits = liveMap.size;
  document.getElementById('bannerSeason').textContent    = `${MONTH_NAMES[monthIndex]} ${new Date().getFullYear()}`;
  document.getElementById('bannerLocation').textContent  = `${district}, ${state}`;
  document.getElementById('bannerSeasonTag').textContent = seasonInfo.tag;
  const liveCountEl = document.getElementById('bannerLiveCount');
  if (liveCountEl) {
    liveCountEl.textContent = liveCount > 0
      ? `📡 ${liveHits} live price${liveHits !== 1 ? 's' : ''} matched from ${liveCount} Agmarknet records`
      : '⚠ Live data unavailable — showing reference prices';
  }

  renderAdvisorGrid('localRecommendationsGrid',  localPicks,  'local',  liveMap);
  renderAdvisorGrid('globalRecommendationsGrid', globalPicks, 'global', liveMap);

  document.getElementById('advisorResults').classList.remove('hidden');
  document.getElementById('advisorEmptyState').classList.add('hidden');
  document.getElementById('advisorResults').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── Crop image helpers ────────────────────────────────────────────────────────

const CROP_IMAGE_CACHE = new Map();

// ── Curated crop name → exact Wikipedia article title ────────────────────────
// More specific patterns come first so they win over generic ones.
// Each entry also carries an optional `commons` URL — a direct Wikimedia CDN
// link used as an instant fallback when the Wikipedia API returns no thumbnail.
const CROP_QUERY_MAP = [
  // Regional / variety-specific (match before generic)
  { re: /alphonso/i,           wiki: 'Alphonso mango',    commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a7/Hapus_Mango.jpg/640px-Hapus_Mango.jpg' },
  { re: /basmati/i,            wiki: 'Basmati',           commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a0/Unhusked_and_husked_basmati_rice.jpg/640px-Unhusked_and_husked_basmati_rice.jpg' },
  { re: /byadagi/i,            wiki: 'Byadagi chilli',    commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/53/Byadagi_chilli.jpg/640px-Byadagi_chilli.jpg' },
  { re: /bt\s*cotton/i,        wiki: 'Bt cotton',         commons: null },
  { re: /finger\s*millet|ragi/i,wiki:'Finger millet',     commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/f/f5/Eleusine_coracana_finger_millet.jpg/640px-Eleusine_coracana_finger_millet.jpg' },
  { re: /pearl\s*millet|bajra/i,wiki:'Pearl millet',      commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/6/66/Pennisetum_glaucum_Millet_Nigeria.jpg/640px-Pennisetum_glaucum_Millet_Nigeria.jpg' },
  { re: /black\s*pepper/i,     wiki: 'Black pepper',      commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/df/Piper_nigrum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-107.jpg/640px-Piper_nigrum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-107.jpg' },
  { re: /pigeon\s*pea|arhar|tur\s*dal/i, wiki: 'Pigeon pea', commons: null },
  { re: /horse\s*gram/i,       wiki: 'Horse gram',        commons: null },
  { re: /black\s*gram|urad/i,  wiki: 'Vigna mungo',       commons: null },

  // Cereals & Grains
  { re: /\brice\b/i,           wiki: 'Rice',              commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/7b/Rice_Orissa_%28India%29_IRRI.jpg/640px-Rice_Orissa_%28India%29_IRRI.jpg' },
  { re: /wheat/i,              wiki: 'Wheat',             commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a7/Camponotus_flavomarginatus_ant.jpg/640px-Camponotus_flavomarginatus_ant.jpg' },
  { re: /maize|corn/i,         wiki: 'Maize',             commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a5/Corn_in_a_garden_%28Unsplash%29.jpg/640px-Corn_in_a_garden_%28Unsplash%29.jpg' },
  { re: /sorghum|jowar/i,      wiki: 'Sorghum',           commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/7e/Sorghum_X_drummondii.jpg/640px-Sorghum_X_drummondii.jpg' },
  { re: /\bmillet\b/i,         wiki: 'Millet',            commons: null },
  { re: /barley/i,             wiki: 'Barley',            commons: null },
  { re: /oat/i,                wiki: 'Oat',               commons: null },

  // Vegetables
  { re: /tomato/i,             wiki: 'Tomato',            commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/89/Tomato_je.jpg/640px-Tomato_je.jpg' },
  { re: /potato/i,             wiki: 'Potato',            commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Potato_and_cross_section.jpg/640px-Potato_and_cross_section.jpg' },
  { re: /onion/i,              wiki: 'Onion',             commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/28/Onion_on_a_white_background.jpg/640px-Onion_on_a_white_background.jpg' },
  { re: /cauliflower/i,        wiki: 'Cauliflower',       commons: null },
  { re: /cabbage/i,            wiki: 'Cabbage',           commons: null },
  { re: /brinjal|eggplant|aubergine/i, wiki: 'Eggplant', commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/b/b6/Solanum_melongena_Blanco1.78.jpg/640px-Solanum_melongena_Blanco1.78.jpg' },
  { re: /okra|bhindi|lady.?finger/i, wiki: 'Okra',       commons: null },
  { re: /pumpkin/i,            wiki: 'Pumpkin',           commons: null },
  { re: /carrot/i,             wiki: 'Carrot',            commons: null },
  { re: /spinach/i,            wiki: 'Spinach',           commons: null },
  { re: /garlic/i,             wiki: 'Garlic',            commons: null },
  { re: /cucumber/i,           wiki: 'Cucumber',          commons: null },
  { re: /bitter\s*gourd|karela/i, wiki: 'Bitter melon',  commons: null },
  { re: /bottle\s*gourd|lauki/i,  wiki: 'Bottle gourd',  commons: null },
  { re: /capsicum|bell\s*pepper/i, wiki: 'Bell pepper',  commons: null },

  // Fruits
  { re: /mango/i,              wiki: 'Mango',             commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/90/Hapus_Mango.jpg/640px-Hapus_Mango.jpg' },
  { re: /banana/i,             wiki: 'Banana',            commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/8a/Banana-Haricot.jpg/640px-Banana-Haricot.jpg' },
  { re: /pomegranate/i,        wiki: 'Pomegranate',       commons: null },
  { re: /grape/i,              wiki: 'Grape',             commons: null },
  { re: /watermelon/i,         wiki: 'Watermelon',        commons: null },
  { re: /papaya/i,             wiki: 'Papaya',            commons: null },
  { re: /guava/i,              wiki: 'Guava',             commons: null },
  { re: /lemon/i,              wiki: 'Lemon',             commons: null },
  { re: /\borange\b/i,         wiki: 'Orange (fruit)',    commons: null },
  { re: /coconut/i,            wiki: 'Coconut',           commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/f/f2/Coconut_on_white.jpg/640px-Coconut_on_white.jpg' },
  { re: /cashew/i,             wiki: 'Cashew',            commons: null },
  { re: /jackfruit/i,          wiki: 'Jackfruit',         commons: null },
  { re: /pineapple/i,          wiki: 'Pineapple',         commons: null },
  { re: /sapota|chiku/i,       wiki: 'Manilkara zapota',  commons: null },

  // Spices
  { re: /chilli|chili|red\s*pepper/i, wiki: 'Chili pepper', commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/91/Cayennes.jpg/640px-Cayennes.jpg' },
  { re: /\bpepper\b/i,         wiki: 'Black pepper',      commons: null },
  { re: /turmeric/i,           wiki: 'Turmeric',          commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/8f/Turmeric_Curcumin.jpg/640px-Turmeric_Curcumin.jpg' },
  { re: /ginger/i,             wiki: 'Ginger',            commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/1e/Ginger_890397.jpg/640px-Ginger_890397.jpg' },
  { re: /cardamom/i,           wiki: 'Cardamom',          commons: null },
  { re: /coriander|dhania/i,   wiki: 'Coriander',         commons: null },
  { re: /cumin|jeera/i,        wiki: 'Cumin',             commons: null },
  { re: /fenugreek|methi/i,    wiki: 'Fenugreek',         commons: null },
  { re: /clove/i,              wiki: 'Clove',             commons: null },
  { re: /cinnamon/i,           wiki: 'Cinnamon',          commons: null },
  { re: /nutmeg/i,             wiki: 'Nutmeg',            commons: null },
  { re: /vanilla/i,            wiki: 'Vanilla',           commons: null },
  { re: /saffron/i,            wiki: 'Saffron',           commons: null },

  // Cash Crops / Plantation
  { re: /cotton/i,             wiki: 'Cotton',            commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/8e/Gossypium_herbaceum_Blanco1.79-cropped.jpg/640px-Gossypium_herbaceum_Blanco1.79-cropped.jpg' },
  { re: /sugarcane|sugar\s*cane/i, wiki: 'Sugarcane',    commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/5f/Sugarcane_field.jpg/640px-Sugarcane_field.jpg' },
  { re: /tobacco/i,            wiki: 'Tobacco',           commons: null },
  { re: /jute/i,               wiki: 'Jute',              commons: null },
  { re: /coffee/i,             wiki: 'Coffee',            commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/45/A_small_cup_of_coffee.JPG/640px-A_small_cup_of_coffee.JPG' },
  { re: /\btea\b/i,            wiki: 'Tea plant',         commons: null },
  { re: /rubber/i,             wiki: 'Natural rubber',    commons: null },
  { re: /areca|betel\s*nut/i,  wiki: 'Areca nut',        commons: null },

  // Oilseeds
  { re: /soybean|soya/i,       wiki: 'Soybean',           commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/f/fa/Soybeanvarieties.jpg/640px-Soybeanvarieties.jpg' },
  { re: /groundnut|peanut/i,   wiki: 'Peanut',            commons: null },
  { re: /sunflower/i,          wiki: 'Sunflower',         commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/40/Sunflower_sky_backdrop.jpg/640px-Sunflower_sky_backdrop.jpg' },
  { re: /mustard/i,            wiki: 'Mustard plant',     commons: 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/5c/Mustard_field_Rajasthan.jpg/640px-Mustard_field_Rajasthan.jpg' },
  { re: /sesame|til\b/i,       wiki: 'Sesame',            commons: null },
  { re: /castor/i,             wiki: 'Castor oil plant',  commons: null },
  { re: /safflower/i,          wiki: 'Safflower',         commons: null },
  { re: /linseed|flax/i,       wiki: 'Flax',              commons: null },
  { re: /rapeseed|canola/i,    wiki: 'Rapeseed',          commons: null },

  // Pulses & Legumes
  { re: /lentil|masoor/i,      wiki: 'Lentil',            commons: null },
  { re: /chickpea|chana|gram/i, wiki: 'Chickpea',         commons: null },
  { re: /moong|mung\s*bean/i,  wiki: 'Mung bean',         commons: null },
  { re: /kidney\s*bean|rajma/i, wiki: 'Kidney bean',      commons: null },
  { re: /\bpea\b/i,            wiki: 'Pea',               commons: null },
  { re: /cowpea|lobia/i,       wiki: 'Cowpea',            commons: null },
  { re: /lupini|lupin/i,       wiki: 'Lupin (plant)',     commons: null },
];

// ── Core Wikipedia fetcher ────────────────────────────────────────────────────
async function tryWikipedia(articleTitle) {
  try {
    const r = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(articleTitle)}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) }
    );
    if (!r.ok) return null;
    const d = await r.json();
    if (d.thumbnail && d.thumbnail.source) {
      // Request a 640px-wide version for crisp 16:9 display
      return d.thumbnail.source.replace(/\/\d+px-/, '/640px-');
    }
  } catch (_) {}
  return null;
}

// ── Main resolver: curated map → Wikipedia API → Commons fallback ─────────────
async function fetchCropImageUrl(cropName) {
  if (CROP_IMAGE_CACHE.has(cropName)) return CROP_IMAGE_CACHE.get(cropName);

  // 1. Find the curated entry for this crop
  const entry = CROP_QUERY_MAP.find(e => e.re.test(cropName));

  // 2. Try Wikipedia with the curated article title (most accurate)
  if (entry) {
    const url = await tryWikipedia(entry.wiki);
    if (url) { CROP_IMAGE_CACHE.set(cropName, url); return url; }
  }

  // 3. If Wikipedia gave no thumbnail, use the hardcoded Wikimedia Commons URL
  if (entry && entry.commons) {
    CROP_IMAGE_CACHE.set(cropName, entry.commons);
    return entry.commons;
  }

  // 4. Last resort — try with cleaned crop name directly
  const base = cropName.replace(/\s*\([^)]*\)/g, '').trim();
  if (!entry || base !== entry.wiki) {
    const url = await tryWikipedia(base);
    if (url) { CROP_IMAGE_CACHE.set(cropName, url); return url; }
  }

  // 5. Nothing found — fall through to gradient fallback in the card
  CROP_IMAGE_CACHE.set(cropName, null);
  return null;
}


// Per-category gradient fallback when no photo is available
function getCategoryGradient(category) {
  const map = {
    'Vegetable': 'linear-gradient(135deg,#14532d,#16a34a)',
    'Spice':     'linear-gradient(135deg,#92400e,#d97706)',
    'Fruit':     'linear-gradient(135deg,#9f1239,#f43f5e)',
    'Grain':     'linear-gradient(135deg,#713f12,#ca8a04)',
    'Cereal':    'linear-gradient(135deg,#78350f,#f59e0b)',
    'Legume':    'linear-gradient(135deg,#14532d,#65a30d)',
    'Oilseed':   'linear-gradient(135deg,#713f12,#eab308)',
    'Fibre':     'linear-gradient(135deg,#1e3a5f,#475569)',
    'Cash Crop': 'linear-gradient(135deg,#1e1b4b,#4f46e5)',
  };
  return map[category] || 'linear-gradient(135deg,#1f3d2e,#2d6a4f)';
}

// After grid renders, fetch and inject photos asynchronously
async function applyCardImages(crops, gridId) {
  for (let i = 0; i < crops.length; i++) {
    const bar = document.getElementById(`cimg-${gridId}-${i}`);
    if (!bar) continue;
    const url = await fetchCropImageUrl(crops[i].name);
    if (url) {
      const img = document.createElement('img');
      img.alt   = crops[i].name;
      // Position absolutely inside the padding-top aspect-ratio container
      // object-fit:cover + object-position:center ensures perfect 16:9 crop
      img.style.cssText = [
        'position:absolute',
        'inset:0',
        'width:100%',
        'height:100%',
        'object-fit:cover',
        'object-position:center center',
        'border-radius:0',          // reset — card wrapper handles corners
        'opacity:0',
        'transition:opacity .6s ease',
      ].join(';');
      img.onload  = () => { img.style.opacity = '1'; };
      img.onerror = () => { img.remove(); };   // gradient fallback stays
      img.src = url;
      bar.appendChild(img);
    }
  }
}

function renderAdvisorGrid(gridId, crops, type, liveMap = new Map()) {
  const grid = document.getElementById(gridId);
  if (!grid) return;
  if (!crops || crops.length === 0) {
    grid.innerHTML = `<div class="col-span-full py-10 text-center text-slate-400 text-sm">No suitable crops found for this combination.</div>`;
    return;
  }

  const isGlobal = type === 'global';

  grid.innerHTML = crops.map((crop, idx) => {
    const live     = liveMap.get(crop.name);
    const isLive   = !!live;
    const basePrice = isLive ? live.modal : crop.mandi;
    const profit    = Math.round(((crop.export - basePrice) / (basePrice || 1)) * 100);
    const demand    = getDemandInfo(crop.name, basePrice, crop.export, null);
    const trend     = isLive ? getTrend(live.modal, crop.mandi) : null;
    const insight   = CROP_INSIGHTS.find(c => c.name.toLowerCase().includes(crop.name.toLowerCase().split(' ')[0]));
    const markets   = insight ? insight.markets : [];
    const gradient  = getCategoryGradient(crop.category);
    const imgBarId  = `cimg-${gridId}-${idx}`;

    const badge = isLive
      ? `<span style="background:#10b981;color:#fff;display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:.1em;"><span style="width:6px;height:6px;background:#fff;border-radius:50%;opacity:.8;display:inline-block;"></span>LIVE</span>`
      : `<span style="background:#94a3b8;color:#fff;display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:.1em;">EST</span>`;

    const trendPill = trend
      ? `<span style="color:${trend.color};font-size:10px;font-weight:800;display:inline-flex;align-items:center;gap:3px;">${trend.icon} ${trend.label} <span style="opacity:.7;">${trend.pct} vs avg</span></span>`
      : '';

    const liveRange = isLive
      ? `<div style="font-size:9px;color:#94a3b8;margin-top:2px;">Range ₹${live.min}–₹${live.max}/kg &nbsp;·&nbsp; ${live.market}</div>`
      : '';

    return `
      <div class="bg-white rounded-[20px] shadow-premium border border-brand-100 hover:border-brand-600/30 hover:shadow-xl transition-all duration-300 group flex flex-col overflow-hidden">

        <!-- ── Crop Image Bar: 16:9 aspect ratio via padding-top trick ── -->
        <div id="${imgBarId}"
             style="position:relative;width:100%;padding-top:56.25%;overflow:hidden;background:${gradient};border-radius:20px 20px 0 0;flex-shrink:0;">
          <!-- All children are absolute so they fill the 16:9 box -->

          <!-- Shimmer sweep while loading -->
          <div style="position:absolute;inset:0;
               background:linear-gradient(90deg,transparent 0%,rgba(255,255,255,.15) 50%,transparent 100%);
               background-size:200% 100%;
               animation:shimmer 1.8s ease-in-out infinite;"></div>

          <!-- Emoji + category fallback (sits behind the photo) -->
          <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;pointer-events:none;user-select:none;">
            <span style="font-size:48px;opacity:.3;filter:drop-shadow(0 2px 10px rgba(0,0,0,.4));line-height:1;">${crop.emoji}</span>
            <span style="font-size:9px;font-weight:800;color:rgba(255,255,255,.45);letter-spacing:.18em;text-transform:uppercase;">${crop.category}</span>
          </div>

          <!-- Bottom vignette for badge legibility -->
          <div style="position:absolute;bottom:0;left:0;right:0;height:52px;
               background:linear-gradient(to top,rgba(0,0,0,.38),transparent);
               pointer-events:none;"></div>

          <!-- Profit badge — bottom-right of image -->
          <div style="position:absolute;bottom:10px;right:10px;
               background:#10b981;color:#fff;
               padding:3px 10px;border-radius:10px;
               font-size:11px;font-weight:900;letter-spacing:.03em;
               box-shadow:0 2px 10px rgba(16,185,129,.45);">+${profit}% profit</div>
        </div>

        <!-- ── Card Body ── -->
        <div class="p-5 flex flex-col flex-1 relative">
          <div class="absolute -right-5 -top-5 w-20 h-20 ${isGlobal ? 'bg-brand-50' : 'bg-amber-50'} rounded-full opacity-50 group-hover:scale-[2.5] transition-transform duration-700"></div>

          <!-- Top row: emoji icon + LIVE badge + demand tag -->
          <div class="flex justify-between items-start mb-2 relative z-10">
            <div class="flex items-center gap-2">
              <div class="w-9 h-9 rounded-xl ${isGlobal ? 'bg-brand-50' : 'bg-amber-50'} flex items-center justify-center text-lg">${crop.emoji}</div>
              ${badge}
            </div>
            <span style="${demand.tagStyle}display:inline-flex;align-items:center;gap:4px;padding:2px 9px;border-radius:999px;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:.1em;">${demand.icon} ${demand.level}</span>
          </div>

          <h4 class="text-base font-serif font-bold text-brand-900 mb-0 relative z-10 leading-tight">${crop.name}</h4>
          ${trendPill ? `<div class="mt-1 mb-2 relative z-10">${trendPill}</div>` : '<div class="mb-2"></div>'}

          ${isGlobal && markets.length > 0 ? `
            <div class="flex flex-wrap gap-1 mb-2 relative z-10">
              ${markets.map(m => `<span class="px-2 py-0.5 text-[9px] font-medium bg-brand-50 border border-brand-100 rounded-lg text-brand-600">${m}</span>`).join('')}
            </div>` : ''}

          <!-- Price block -->
          <div class="mt-auto bg-slate-50 rounded-xl p-3.5 relative z-10 border border-slate-100 space-y-1.5">
            <div class="flex justify-between items-start">
              <div>
                <span class="text-[9px] font-bold text-slate-400 uppercase">${isLive ? 'Live Mandi' : 'Ref. Mandi'}</span>
                <div class="text-sm font-bold text-slate-700">₹${basePrice}<span class="text-[9px] font-normal text-slate-400">/kg</span></div>
                ${liveRange}
              </div>
              <div class="text-right">
                <span class="text-[9px] font-bold ${isGlobal ? 'text-brand-600' : 'text-amber-600'} uppercase">${isGlobal ? 'Export Price' : 'Market Rate'}</span>
                <div class="text-sm font-black ${isGlobal ? 'text-brand-600' : 'text-amber-600'}">₹${crop.export}<span class="text-[9px] font-normal text-slate-400">/kg</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  // Inject real crop photos after the grid renders (non-blocking)
  applyCardImages(crops, gridId);
}



// ══════════════════════════════════════════════════════════════════════════════
// LANGUAGE / I18N SYSTEM
// ══════════════════════════════════════════════════════════════════════════════
const TRANSLATIONS = {
  en: {
    // ── Nav
    nav_dashboard:   'Dashboard',
    nav_market:      'Market',
    nav_performance: 'Performance',
    nav_advisor:     'Crop Advisor',
    nav_signout:     'Sign Out',
    // ── Header
    badge_verified:  'Verified Producer',
    // ── Batch Form
    batch_register_title: 'Register a New Batch',
    label_crop_category:  'Crop Category',
    label_batch_weight:   'Batch Weight (tonnes)',
    label_harvest_date:   'Harvest Date',
    btn_register_batch:   'Register Batch',
    crop_search_placeholder: 'Search or choose crop...',
    // ── Inventory Table
    inv_title:        'Batch Inventory',
    inv_subtitle:     'Active Listings',
    th_reference:     'Reference',
    th_crop:          'Crop',
    th_weight:        'Weight',
    th_demand:        'Demand',
    th_global_status: 'Global Status',
    th_supply_chain:  'Supply Chain',
    // ── Performance
    perf_title:           'Performance Analytics',
    perf_subtitle:        'Real-time data from your export history and buyer ratings.',
    stat_revenue:         'Total Revenue',
    stat_volume:          'Volume Supplied',
    stat_trust:           'Exporter Trust Score',
    stat_trust_pending:   'Waiting for first review',
    hist_title:           'Transaction History',
    th_date:              'Date',
    th_exporter:          'Exporter',
    th_status:            'Status',
    th_batch_weight:      'Batch Weight',
    perf_quality_title:   'Quality Consistency',
    perf_quality_sub:     'Batch Approval Rate',
    perf_delivery_title:  'On-Time Delivery',
    perf_delivery_sub:    'Warehouse Schedule Sync',
    perf_cta_title:       'How to get your first stat?',
    perf_cta_body:        'Connect with an exporter, pass the quality check, and ship your batch.',
    btn_market_grid:      'Go to Market Grid',
    no_deals:             'No deals completed yet.',
    no_deals_sub:         'Complete your first shipment to see detailed analytics and payment history.',
    find_export_opp:      'Find First Export Opportunity →',
    // ── AI Advisor
    advisor_eyebrow:      'Intelligent Crop Planning',
    advisor_title:        'AI Crop Advisor',
    advisor_subtitle:     'Enter your location and planting month — our AI engine will recommend the best crops for your local market and global export demand.',
    advisor_powered_by:   'Powered by',
    advisor_powered_name: 'AgriBridge',
    advisor_powered_sub:  'AI Advisory',
    form_section_title:   'Location & Season Details',
    form_section_sub:     "Recommendations are tailored to your region's soil type, climate, and market access.",
    label_month:          'Sowing Month',
    label_state:          'State',
    label_district:       'District',
    opt_select_month:     '— Select Month —',
    opt_select_state:     '— Select State —',
    opt_select_district:  '— Select District —',
    opt_select_state_first: '— Select State First —',
    btn_generate:         'Generate Recommendations',
    loading_text:         'Connecting to Agmarknet…',
    loading_sub:          'Fetching live mandi prices for your district — this takes a few seconds.',
    local_picks_title:    'Local Market Picks',
    local_picks_sub:      'Best crops for regional mandis and domestic demand',
    global_picks_title:   'Global Export Opportunities',
    global_picks_sub:     'High-premium crops with strong international buyer demand',
    empty_title:          'Your personalised crop plan awaits',
    empty_sub:            'Fill in the details above and hit Generate Recommendations',
    divider_global:       'Global Export Potential',
  },
  kn: {
    // ── Nav
    nav_dashboard:   'ಡ್ಯಾಶ್‌ಬೋರ್ಡ್',
    nav_market:      'ಮಾರುಕಟ್ಟೆ',
    nav_performance: 'ಕಾರ್ಯಕ್ಷಮತೆ',
    nav_advisor:     'ಬೆಳೆ ಸಲಹೆ',
    nav_signout:     'ಸೈನ್ ಔಟ್',
    // ── Header
    badge_verified:  'ಪರಿಶೀಲಿತ ಉತ್ಪಾದಕ',
    // ── Batch Form
    batch_register_title: 'ಹೊಸ ಬ್ಯಾಚ್ ನೋಂದಾಯಿಸಿ',
    label_crop_category:  'ಬೆಳೆ ವರ್ಗ',
    label_batch_weight:   'ಬ್ಯಾಚ್ ತೂಕ (ಟನ್)',
    label_harvest_date:   'ಕೊಯ್ಲು ದಿನಾಂಕ',
    btn_register_batch:   'ಬ್ಯಾಚ್ ನೋಂದಾಯಿಸಿ',
    crop_search_placeholder: 'ಬೆಳೆ ಹುಡುಕಿ...',
    // ── Inventory Table
    inv_title:        'ಬ್ಯಾಚ್ ಇನ್ವೆಂಟರಿ',
    inv_subtitle:     'ಸಕ್ರಿಯ ಪಟ್ಟಿಗಳು',
    th_reference:     'ಉಲ್ಲೇಖ',
    th_crop:          'ಬೆಳೆ',
    th_weight:        'ತೂಕ',
    th_demand:        'ಬೇಡಿಕೆ',
    th_global_status: 'ಜಾಗತಿಕ ಸ್ಥಿತಿ',
    th_supply_chain:  'ಸರಬರಾಜು ಸರಪಳಿ',
    // ── Performance
    perf_title:           'ಕಾರ್ಯಕ್ಷಮತೆ ವಿಶ್ಲೇಷಣೆ',
    perf_subtitle:        'ನಿಮ್ಮ ರಫ್ತು ಇತಿಹಾಸ ಮತ್ತು ಖರೀದಿದಾರರ ರೇಟಿಂಗ್‌ನಿಂದ ನೈಜ-ಸಮಯ ಡೇಟಾ.',
    stat_revenue:         'ಒಟ್ಟು ಆದಾಯ',
    stat_volume:          'ಸರಬರಾಜು ಪ್ರಮಾಣ',
    stat_trust:           'ರಫ್ತುದಾರ ನಂಬಿಕೆ ಅಂಕ',
    stat_trust_pending:   'ಮೊದಲ ವಿಮರ್ಶೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ',
    hist_title:           'ವಹಿವಾಟು ಇತಿಹಾಸ',
    th_date:              'ದಿನಾಂಕ',
    th_exporter:          'ರಫ್ತುದಾರ',
    th_status:            'ಸ್ಥಿತಿ',
    th_batch_weight:      'ಬ್ಯಾಚ್ ತೂಕ',
    perf_quality_title:   'ಗುಣಮಟ್ಟ ಸ್ಥಿರತೆ',
    perf_quality_sub:     'ಬ್ಯಾಚ್ ಅನುಮೋದನೆ ದರ',
    perf_delivery_title:  'ಸಮಯಕ್ಕೆ ಡೆಲಿವರಿ',
    perf_delivery_sub:    'ಗೋದಾಮಿನ ವೇಳಾಪಟ್ಟಿ ಸಿಂಕ್',
    perf_cta_title:       'ಮೊದಲ ಅಂಕ ಹೇಗೆ ಪಡೆಯಬೇಕು?',
    perf_cta_body:        'ರಫ್ತುದಾರರೊಂದಿಗೆ ಸಂಪರ್ಕ ಸಾಧಿಸಿ, ಗುಣಮಟ್ಟ ಪರೀಕ್ಷೆ ಪಾಸ್ ಮಾಡಿ, ಮತ್ತು ಬ್ಯಾಚ್ ಕಳುಹಿಸಿ.',
    btn_market_grid:      'ಮಾರುಕಟ್ಟೆ ಗ್ರಿಡ್‌ಗೆ ಹೋಗಿ',
    no_deals:             'ಇನ್ನೂ ಯಾವುದೇ ವಹಿವಾಟು ಮುಗಿದಿಲ್ಲ.',
    no_deals_sub:         'ವಿವರವಾದ ವಿಶ್ಲೇಷಣೆ ನೋಡಲು ಮೊದಲ ಶಿಪ್‌ಮೆಂಟ್ ಪೂರ್ಣಗೊಳಿಸಿ.',
    find_export_opp:      'ಮೊದಲ ರಫ್ತು ಅವಕಾಶ ಹುಡುಕಿ →',
    // ── AI Advisor
    advisor_eyebrow:      'ಬುದ್ಧಿವಂತ ಬೆಳೆ ಯೋಜನೆ',
    advisor_title:        'AI ಬೆಳೆ ಸಲಹೆಗಾರ',
    advisor_subtitle:     'ನಿಮ್ಮ ಸ್ಥಳ ಮತ್ತು ಬಿತ್ತನೆ ತಿಂಗಳನ್ನು ನಮೂದಿಸಿ — ನಮ್ಮ AI ಸ್ಥಳೀಯ ಮತ್ತು ಜಾಗತಿಕ ಬೇಡಿಕೆ ಆಧಾರದ ಮೇಲೆ ಉತ್ತಮ ಬೆಳೆಗಳನ್ನು ಶಿಫಾರಸು ಮಾಡುತ್ತದೆ.',
    advisor_powered_by:   'ಶಕ್ತಿ ನೀಡಿದ್ದು',
    advisor_powered_name: 'AgriBridge',
    advisor_powered_sub:  'AI ಸಲಹೆ',
    form_section_title:   'ಸ್ಥಳ & ಋತು ವಿವರ',
    form_section_sub:     'ನಿಮ್ಮ ಪ್ರದೇಶದ ಮಣ್ಣಿನ ಪ್ರಕಾರ, ಹವಾಮಾನ ಮತ್ತು ಮಾರುಕಟ್ಟೆ ಪ್ರವೇಶದ ಆಧಾರದ ಮೇಲೆ ಶಿಫಾರಸುಗಳು.',
    label_month:          'ಬಿತ್ತನೆ ತಿಂಗಳು',
    label_state:          'ರಾಜ್ಯ',
    label_district:       'ಜಿಲ್ಲೆ',
    opt_select_month:     '— ತಿಂಗಳು ಆಯ್ಕೆ ಮಾಡಿ —',
    opt_select_state:     '— ರಾಜ್ಯ ಆಯ್ಕೆ ಮಾಡಿ —',
    opt_select_district:  '— ಜಿಲ್ಲೆ ಆಯ್ಕೆ ಮಾಡಿ —',
    opt_select_state_first: '— ಮೊದಲು ರಾಜ್ಯ ಆಯ್ಕೆ ಮಾಡಿ —',
    btn_generate:         'ಶಿಫಾರಸುಗಳನ್ನು ರಚಿಸಿ',
    loading_text:         'Agmarknet ಗೆ ಸಂಪರ್ಕಿಸಲಾಗುತ್ತಿದೆ…',
    loading_sub:          'ನಿಮ್ಮ ಜಿಲ್ಲೆಯ ಮಾಂಡಿ ಬೆಲೆ ತರಲಾಗುತ್ತಿದೆ — ಇದು ಕೆಲ ಸೆಕೆಂಡ್ ತೆಗೆದುಕೊಳ್ಳುತ್ತದೆ.',
    local_picks_title:    'ಸ್ಥಳೀಯ ಮಾರುಕಟ್ಟೆ ಆಯ್ಕೆಗಳು',
    local_picks_sub:      'ಸ್ಥಳೀಯ ಮಾಂಡಿ ಮತ್ತು ದೇಶೀಯ ಬೇಡಿಕೆಗೆ ಉತ್ತಮ ಬೆಳೆಗಳು',
    global_picks_title:   'ಜಾಗತಿಕ ರಫ್ತು ಅವಕಾಶಗಳು',
    global_picks_sub:     'ಬಲವಾದ ಅಂತಾರಾಷ್ಟ್ರೀಯ ಬೇಡಿಕೆ ಇರುವ ಉನ್ನತ ಬೆಲೆಯ ಬೆಳೆಗಳು',
    empty_title:          'ನಿಮ್ಮ ವೈಯಕ್ತಿಕ ಬೆಳೆ ಯೋಜನೆ ಸಿದ್ಧ',
    empty_sub:            'ಮೇಲಿನ ವಿವರ ತುಂಬಿ ಶಿಫಾರಸುಗಳನ್ನು ರಚಿಸಿ ಕ್ಲಿಕ್ ಮಾಡಿ',
    divider_global:       'ಜಾಗತಿಕ ರಫ್ತು ಸಾಮರ್ಥ್ಯ',
  },
};

// DOM selector → translation key map for elements without data-i18n
const DOM_MAP = [
  // Nav (plain text nodes inside <a> tags)
  { sel: '#nav-dashboard',   key: 'nav_dashboard',   type: 'lastText' },
  { sel: '#nav-market',      key: 'nav_market',       type: 'lastText' },
  { sel: '#nav-performance', key: 'nav_performance',  type: 'lastText' },
  { sel: '#nav-ai-advisor',  key: 'nav_advisor',      type: 'lastText' },
  // Batch form
  { sel: '#submitBatchBtn span, #submitBatchBtn', key: 'btn_register_batch', type: 'text' },
  // Inventory
  { sel: '.inv-th-ref',   key: 'th_reference',   type: 'text' },
  { sel: '.inv-th-crop',  key: 'th_crop',        type: 'text' },
  { sel: '.inv-th-wt',    key: 'th_weight',      type: 'text' },
  { sel: '.inv-th-dem',   key: 'th_demand',      type: 'text' },
  { sel: '.inv-th-glob',  key: 'th_global_status', type: 'text' },
  { sel: '.inv-th-sup',   key: 'th_supply_chain', type: 'text' },
  // Performance table headers
  { sel: '.perf-th-date', key: 'th_date',        type: 'text' },
  { sel: '.perf-th-crop', key: 'th_crop',        type: 'text' },
  { sel: '.perf-th-exp',  key: 'th_exporter',    type: 'text' },
  { sel: '.perf-th-wt',   key: 'th_batch_weight', type: 'text' },
  { sel: '.perf-th-stat', key: 'th_status',      type: 'text' },
  // Advisor form
  { sel: 'label[for="advisorMonth"]', key: 'label_month',    type: 'text' },
  { sel: 'label[for="advisorState"]', key: 'label_state',    type: 'text' },
  { sel: 'label[for="advisorDistrict"]', key: 'label_district', type: 'text' },
  { sel: '#advisorMonth option[value=""]', key: 'opt_select_month', type: 'text' },
  { sel: '#advisorState option[value=""]', key: 'opt_select_state', type: 'text' },
  { sel: '#generateAdvisorBtn',         key: 'btn_generate',  type: 'lastText' },
  { sel: '#loadingStepText',            key: 'loading_text',  type: 'text' },
  { sel: '#loadingStepText + p',        key: 'loading_sub',   type: 'text' },
  // Results section headings (rendered by JS — re-query every call)
  { sel: '#localRecommendationsGrid',  key: null, type: 'skip' },
  { sel: '#globalRecommendationsGrid', key: null, type: 'skip' },
];

let currentLang = 'en';

// Helper: sets the last non-empty text node of an element
function setLastTextNode(el, text) {
  for (let i = el.childNodes.length - 1; i >= 0; i--) {
    const node = el.childNodes[i];
    if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
      node.textContent = ' ' + text;
      return;
    }
  }
  // Fallback: no text node found, append one
  el.appendChild(document.createTextNode(' ' + text));
}

function setLanguage(lang) {
  currentLang = lang;
  const T = TRANSLATIONS[lang];
  if (!T) return;

  // 1. data-i18n tagged elements (few, but keep for safety)
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (T[key] !== undefined) el.textContent = T[key];
  });

  // 2. DOM_MAP selector-driven updates
  DOM_MAP.forEach(({ sel, key, type }) => {
    if (type === 'skip') return;
    document.querySelectorAll(sel).forEach(el => {
      if (!el || !T[key]) return;
      if (type === 'lastText') setLastTextNode(el, T[key]);
      else el.textContent = T[key];
    });
  });

  // 3. Input placeholders
  const cs = document.getElementById('cropSearch');
  if (cs) cs.placeholder = T.crop_search_placeholder;

  // 4. Advisor form select first options (dynamic options rebuilt per session)
  const mSel = document.getElementById('advisorMonth');
  if (mSel && mSel.options[0] && mSel.options[0].value === '') mSel.options[0].text = T.opt_select_month;
  const sSel = document.getElementById('advisorState');
  if (sSel && sSel.options[0] && sSel.options[0].value === '') sSel.options[0].text = T.opt_select_state;
  const dSel = document.getElementById('advisorDistrict');
  if (dSel && dSel.options[0] && dSel.options[0].value === '') {
    dSel.options[0].text = (dSel.options[0].text.includes('State') || dSel.options[0].text.includes('ರಾಜ್ಯ'))
      ? T.opt_select_state_first
      : T.opt_select_district;
  }

  // 5. Advisor results section labels (update headings if results visible)
  const locTitle   = document.querySelector('#advisorResults h3:first-of-type');
  const locSub     = document.querySelector('#advisorResults h3:first-of-type + p');
  const globTitle  = document.querySelector('#globalRecommendationsGrid')?.previousElementSibling?.querySelector('h3');
  const globSub    = document.querySelector('#globalRecommendationsGrid')?.previousElementSibling?.querySelector('p');
  const emptyTitle = document.querySelector('#advisorEmptyState p:first-of-type');
  const emptySub   = document.querySelector('#advisorEmptyState p:last-of-type');
  const divText    = document.querySelector('#advisorResults .flex.items-center.gap-4 span');

  if (locTitle)   locTitle.textContent  = T.local_picks_title;
  if (locSub)     locSub.textContent    = T.local_picks_sub;
  if (globTitle)  globTitle.textContent = T.global_picks_title;
  if (globSub)    globSub.textContent   = T.global_picks_sub;
  if (emptyTitle) emptyTitle.textContent = T.empty_title;
  if (emptySub)   emptySub.textContent  = T.empty_sub;
  if (divText)    divText.textContent   = T.divider_global;

  // 6. Advisor powered-by card
  const advisorPoweredBy = document.querySelector('#aiAdvisorView .bg-brand-900 p:first-child');
  if (advisorPoweredBy) advisorPoweredBy.textContent = T.advisor_powered_by;

  // 7. Form section header
  const formTitle = document.querySelector('#aiAdvisorView .px-8.py-6 h3');
  const formSub   = document.querySelector('#aiAdvisorView .px-8.py-6 p');
  if (formTitle) formTitle.textContent = T.form_section_title;
  if (formSub)   formSub.textContent   = T.form_section_sub;

  // 8. Toggle button & check marks
  const lbl = document.getElementById('langBtnLabel');
  if (lbl) lbl.textContent = lang === 'kn' ? 'ಕನ್ನಡ' : 'EN';
  document.getElementById('langCheck_en')?.classList.toggle('hidden', lang !== 'en');
  document.getElementById('langCheck_kn')?.classList.toggle('hidden', lang !== 'kn');

  // 9. Font family
  document.body.style.fontFamily = lang === 'kn'
    ? "'Noto Sans Kannada','DM Sans',sans-serif"
    : '';

  // 10. html lang attribute for accessibility
  document.documentElement.lang = lang;

  try { localStorage.setItem('agribridge_lang', lang); } catch (_) {}
  closeLangMenu();
}

function toggleLangMenu() {
  document.getElementById('langMenu').classList.toggle('hidden');
}
function closeLangMenu() {
  const m = document.getElementById('langMenu');
  if (m) m.classList.add('hidden');
}
document.addEventListener('click', e => {
  const wrap = document.getElementById('langToggleWrap');
  if (wrap && !wrap.contains(e.target)) closeLangMenu();
});
// Restore saved language after DOM ready
document.addEventListener('DOMContentLoaded', () => {
  try {
    const saved = localStorage.getItem('agribridge_lang');
    if (saved && TRANSLATIONS[saved]) setLanguage(saved);
  } catch (_) {}
}, { once: true });

// ── FULFILL REQUEST MODAL LOGIC ──────────────────────────────
let currentFulfillCrop = '';
let currentFulfillSourceId = '';

function openFulfillModal(crop, qty, price, expiry, id) {
  currentFulfillCrop = crop;
  currentFulfillSourceId = id;
  
  document.getElementById('fulfillCropName').textContent = crop;
  document.getElementById('fulfillTargetQty').textContent = qty + ' Tons';
  document.getElementById('fulfillTargetPrice').textContent = '₹' + price + '/kg';
  document.getElementById('fulfillExpiry').textContent = expiry;
  
  const modal = document.getElementById('fulfillModal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function closeFulfillModal() {
  const modal = document.getElementById('fulfillModal');
  if (modal) {
    modal.classList.remove('flex');
    modal.classList.add('hidden');
  }
  const form = document.getElementById('fulfillForm');
  if (form) form.reset();
  const errEl = document.getElementById('fulfillError');
  if (errEl) errEl.textContent = '';
  currentFulfillCrop = '';
  currentFulfillSourceId = '';
}

function showFulfillError(msg) {
  const el = document.getElementById('fulfillError');
  if (el) el.textContent = msg;
}

// ── TOAST NOTIFICATION ───────────────────────────────────────
function showToast(title, subtitle = '') {
  // Inject toast container if not already in DOM
  let toast = document.getElementById('farmerToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'farmerToast';
    toast.style.cssText = [
      'position:fixed','bottom:2.5rem','right:2.5rem',
      'background:#0d2e12','color:#fff',
      'padding:1.25rem 2rem','border-radius:1rem',
      'box-shadow:0 8px 32px rgba(13,46,18,0.35)',
      'display:flex','align-items:center','gap:1rem',
      'transform:translateY(5rem)','opacity:0',
      'transition:all 0.35s cubic-bezier(0.4,0,0.2,1)',
      'z-index:9999','max-width:360px',
    ].join(';');
    toast.innerHTML = `
      <div style="width:2rem;height:2rem;border-radius:50%;background:#22842e;display:flex;align-items:center;justify-content:center;font-size:1rem;flex-shrink:0;">✓</div>
      <div><p id="farmerToastTitle" style="font-weight:700;font-size:0.875rem;margin:0;"></p><p id="farmerToastSub" style="font-size:0.7rem;color:rgba(255,255,255,0.6);margin:0.15rem 0 0;"></p></div>
    `;
    document.body.appendChild(toast);
  }
  document.getElementById('farmerToastTitle').textContent = title;
  document.getElementById('farmerToastSub').textContent = subtitle;
  // Animate in
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });
  // Animate out after 3.5s
  clearTimeout(toast._hideTimeout);
  toast._hideTimeout = setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(5rem)';
  }, 3500);
}

// ── SUBMIT FULFILL PLEDGE ────────────────────────────────────
async function submitFulfillPledge(e) {
  e.preventDefault();

  const qty   = parseFloat(document.getElementById('fulfillQty')?.value);
  const price = parseFloat(document.getElementById('fulfillPrice')?.value);

  if (!qty || qty <= 0)   { showFulfillError('Please enter a valid quantity.'); return; }
  if (!price || price <= 0) { showFulfillError('Please enter a valid price.'); return; }
  if (!currentFulfillCrop)  { showFulfillError('No crop selected. Please reopen the modal.'); return; }
  if (!currentUser)         { showFulfillError('You must be logged in to submit a pledge.'); return; }

  showFulfillError('');
  const btn = e.target.querySelector('button[type="submit"]');
  const originalText = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Submitting…'; }

  try {
    // Check for existing active batch matching this crop for the current farmer
    const { data: existing, error: findErr } = await supabaseClient
      .from('crop_listings')
      .select('id')
      .eq('farmer_id', currentUser.id)
      .eq('crop_type', currentFulfillCrop)
      .eq('status', 'active')
      .maybeSingle();

    if (findErr) throw findErr;

    if (existing) {
      // Update the existing batch with new quantity and price
      const { error: updateErr } = await supabaseClient
        .from('crop_listings')
        .update({ quantity: qty, price_per_unit: price })
        .eq('id', existing.id);
      if (updateErr) throw updateErr;
    } else {
      // Insert a new batch row
      const { error: insertErr } = await supabaseClient
        .from('crop_listings')
        .insert([{
          farmer_id:     currentUser.id,
          crop_type:     currentFulfillCrop,
          quantity:      qty,
          price_per_unit: price,
          status:        'active'
        }]);
      if (insertErr) throw insertErr;
    }

    closeFulfillModal();
    loadBatches();
    showToast('Pledge Submitted!', 'The exporter can now see your batch.');

  } catch (err) {
    showFulfillError('Error: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = originalText; }
  }
}
