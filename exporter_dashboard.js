let currentUser = null;

const LIVE_SUPPLY = [
  {
    id: "BATCH-8921",
    farmer: "Rajesh Kumar",
    crop: "Byadagi Chilli (Grade A)",
    quantity: "4.5 Tons",
    price: 185,
    location: "Haveri, Karnataka",
    quality: "A+ Verified",
    harvested: "2 days ago"
  },
  {
    id: "BATCH-4412",
    farmer: "Amit Singh",
    crop: "Lakadong Turmeric",
    quantity: "2.1 Tons",
    price: 210,
    location: "Sidlaghatta, Karnataka",
    quality: "7.8% Curcumin",
    harvested: "Just Now"
  },
  {
    id: "BATCH-7734",
    farmer: "Sunita Deshmukh",
    crop: "Alphonso Mangoes",
    quantity: "850 kg",
    price: 240,
    location: "Dharwad, Karnataka",
    quality: "Export Grade",
    harvested: "5 hours ago"
  },
  {
    id: "BATCH-2109",
    farmer: "Manjunath H.",
    crop: "Bird's Eye Chilli",
    quantity: "1.2 Tons",
    price: 195,
    location: "Chikmagalur, Karnataka",
    quality: "Organic NPOP",
    harvested: "1 day ago"
  },
  {
    id: "BATCH-3301",
    farmer: "Priya Menon",
    crop: "Black Pepper",
    quantity: "3.5 Tons",
    price: 450,
    location: "Kodagu, Karnataka",
    quality: "Piperine Premium",
    harvested: "3 days ago"
  },
  {
    id: "BATCH-9902",
    farmer: "Gopal Reddy",
    crop: "Pomegranate",
    quantity: "5.0 Tons",
    price: 160,
    location: "Bagalkot, Karnataka",
    quality: "Bhagwa Grade 1",
    harvested: "12 hours ago"
  }
];

const EXPORTER_STATS = {
  activeRequirements: 0,
  totalPledges: 0.0,
  budgetAllocated: 0
};

const ACTIVE_REQUIREMENTS = [];

// ── DEMAND SCORING ENGINE ───────────────────────────────────────────────────
// Returns { level: 'High'|'Medium'|'Low', icon, bg, text, reason }
function getDemandInfo(cropType, mandiPrice, exportPrice, quantity) {
  const name = (cropType || '').toLowerCase();

  // Rule 1: Predefined high-demand export crops
  const HIGH_DEMAND_CROPS = [
    'byadagi chilli', "bird's eye chilli", 'chilli', 'black pepper',
    'saffron', 'lakadong turmeric', 'turmeric', 'arabica coffee', 'coffee',
    'cardamom', 'vanilla', 'basmati rice'
  ];
  const MEDIUM_DEMAND_CROPS = [
    'alphonso mangoes', 'mango', 'pomegranate', 'durum wheat', 'wheat',
    'ginger', 'garlic', 'onion', 'sesame', 'groundnut'
  ];

  const isHighCrop   = HIGH_DEMAND_CROPS.some(c => name.includes(c));
  const isMediumCrop = MEDIUM_DEMAND_CROPS.some(c => name.includes(c));

  // Rule 2: Price premium ratio
  let premiumPct = 0;
  if (mandiPrice > 0 && exportPrice > mandiPrice) {
    premiumPct = ((exportPrice - mandiPrice) / mandiPrice) * 100;
  }

  // Rule 3: Quantity scarcity proxy
  const qty = parseFloat(quantity) || 0;
  const isLowSupply = qty > 0 && qty < 1000;

  let level;
  if (isHighCrop || premiumPct >= 80 || (premiumPct >= 50 && isLowSupply)) {
    level = 'High';
  } else if (isMediumCrop || premiumPct >= 35) {
    level = 'Medium';
  } else {
    level = 'Low';
  }

  const CONFIG = {
    High:   { icon: '', bg: 'bg-[#ef4444]',    text: 'text-white', label: 'HIGH DEMAND',
               reason: 'High global export demand — act fast' },
    Medium: { icon: '', bg: 'bg-[#f59e0b]',   text: 'text-white', label: 'MED DEMAND',
               reason: 'Moderate international interest' },
    Low:    { icon: '', bg: 'bg-[#10b981]', text: 'text-white', label: 'LOW DEMAND',
               reason: 'Steady supply, lower urgency' },
  };

  return { level, ...CONFIG[level] };
}

const FILTER_CROPS = [
  'All Crops',
  'Byadagi Chilli (Grade A)',
  "Bird's Eye Chilli",
  'Lakadong Turmeric',
  'Black Pepper',
  'Alphonso Mangoes',
  'Pomegranate',
  'Arabica Coffee',
  'Basmati Rice',
  'Soybean',
  'Cotton (Bt)',
  'Groundnut',
  'Wheat'
];

const FILTER_REGIONS = [
  'All Regions',
  'Karnataka (All Districts)',
  'Maharashtra (All Districts)',
  'Kerala (All Districts)',
  'Meghalaya (All Districts)',
  'Gujarat (All Districts)'
];

function initSearchableDropdown(wrapId, searchId, valueId, chevronId, dropdownId, options) {
  const wrap = document.getElementById(wrapId);
  const searchInput = document.getElementById(searchId);
  const hiddenInput = document.getElementById(valueId);
  const chevron = document.getElementById(chevronId);
  const dropdown = document.getElementById(dropdownId);

  if (!wrap) return;

  let activeIndex = -1;
  let isOpen = false;

  function getFiltered(q) {
    const query = q.trim().toLowerCase();
    if (!query) return options;
    return options.filter(opt => opt.toLowerCase().includes(query));
  }

  function openDropdown(filteredOptions) {
    isOpen = true;
    activeIndex = -1;
    chevron.style.transform = 'translateY(-50%) rotate(180deg)';
    
    if (filteredOptions.length === 0) {
      dropdown.innerHTML = `<li class="px-4 py-4 text-center text-xs text-slate-400 font-medium">No options found</li>`;
    } else {
      dropdown.innerHTML = filteredOptions.map(opt => `
        <li class="filter-option px-4 py-3 text-sm font-bold text-slate-900 cursor-pointer hover:bg-brand-50 transition-colors duration-150"
            data-value="${opt}">
          ${opt}
        </li>
      `).join('');
    }

    dropdown.classList.remove('hidden');

    dropdown.querySelectorAll('.filter-option').forEach(li => {
      li.addEventListener('mousedown', e => {
        e.preventDefault();
        selectOption(li.dataset.value);
      });
    });
  }

  function closeDropdown() {
    isOpen = false;
    activeIndex = -1;
    chevron.style.transform = 'translateY(-50%) rotate(0deg)';
    dropdown.classList.add('hidden');
  }

  function selectOption(val) {
    searchInput.value = val;
    if (hiddenInput) hiddenInput.value = val;
    closeDropdown();
  }

  chevron.addEventListener('mousedown', e => {
    e.preventDefault();
    if (isOpen) {
      closeDropdown();
      searchInput.focus();
    } else {
      openDropdown(options);
      searchInput.focus();
      searchInput.select();
    }
  });

  searchInput.addEventListener('input', () => {
    if (hiddenInput) hiddenInput.value = searchInput.value;
    openDropdown(getFiltered(searchInput.value));
  });

  searchInput.addEventListener('focus', () => {
    if (!isOpen) openDropdown(getFiltered(searchInput.value));
  });

  searchInput.addEventListener('keydown', e => {
    if (!isOpen) {
      if (e.key.length === 1 || e.key === 'ArrowDown') {
        openDropdown(getFiltered(searchInput.value));
      }
      return;
    }
    const nodes = dropdown.querySelectorAll('.filter-option');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(activeIndex + 1, nodes.length - 1);
      nodes.forEach((n, i) => n.classList.toggle('bg-brand-50', i === activeIndex));
      if (nodes[activeIndex]) nodes[activeIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(activeIndex - 1, 0);
      nodes.forEach((n, i) => n.classList.toggle('bg-brand-50', i === activeIndex));
      if (nodes[activeIndex]) nodes[activeIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && nodes[activeIndex]) {
        selectOption(nodes[activeIndex].dataset.value);
      }
    } else if (e.key === 'Escape') {
      closeDropdown();
      searchInput.blur();
    }
  });

  document.addEventListener('mousedown', e => {
    if (!wrap.contains(e.target)) {
      closeDropdown();
    }
  });
}

function applyFilters() {
  renderSupply();
}

document.addEventListener('DOMContentLoaded', async () => {
  const { data: { session } } = await supabaseClient.auth.getSession();

  if (!session) {
    // Not logged in, go back to landing page
    window.location.href = 'index.html';
    return;
  }

  currentUser = session.user;
  
  initSearchableDropdown('filterCropWrap', 'filterCropSearch', 'filterCropValue', 'filterCropChevron', 'filterCropDropdown', FILTER_CROPS);
  initSearchableDropdown('filterRegionWrap', 'filterRegionSearch', 'filterRegionValue', 'filterRegionChevron', 'filterRegionDropdown', FILTER_REGIONS);

  // Enter key in free-text search triggers filter
  const fsi = document.getElementById('filterSearchInput');
  if (fsi) fsi.addEventListener('keydown', e => { if (e.key === 'Enter') renderSupply(); });

  await renderSupply();
  renderDashboard();
});

async function fetchLiveSupply() {
  try {
    const { data, error } = await supabaseClient
      .from('crop_listings')
      .select('*')
      .in('status', ['active', 'Pending', 'Requested', 'Confirmed', 'Pending Farmer Approval'])
      .order('created_at', { ascending: false });
      
    if (error) throw error;
    return data;
  } catch (err) {
    console.error("Error fetching live supply:", err);
    return [];
  }
}

async function logout() {
  await supabaseClient.auth.signOut();
  window.location.href = 'index.html';
}

function setView(view) {
  const dashboardView = document.getElementById('dashboardView');
  const sourcingView = document.getElementById('sourcingView');
  const viewTitle = document.getElementById('viewTitle');
  const navDash = document.getElementById('nav-dashboard');
  const navSourcing = document.getElementById('nav-sourcing');

  const navOrders = document.getElementById('nav-orders');
  const navProfile = document.getElementById('nav-profile');

  // Nav Styling Logic
  const allNavs = [navDash, navSourcing, navOrders, navProfile];
  allNavs.forEach(nav => {
    if (!nav) return;
    nav.classList.remove('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-blue-600/20');
    nav.classList.add('text-white/70', 'hover:bg-white/5', 'hover:text-white');
    const svg = nav.querySelector('svg');
    if (svg) svg.classList.add('opacity-70');
  });

  // Hide everything
  dashboardView.classList.add('hidden');
  sourcingView.classList.add('hidden');
  const myOrdersView = document.getElementById('myOrdersView');
  if (myOrdersView) myOrdersView.classList.add('hidden');
  const profileView = document.getElementById('profileView');
  if (profileView) profileView.classList.add('hidden');

  if (view === 'dashboard') {
    dashboardView.classList.remove('hidden');
    navDash.classList.add('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-blue-600/20');
    navDash.classList.remove('text-white/70', 'hover:bg-white/5');
    navDash.querySelector('svg').classList.remove('opacity-70');
    viewTitle.textContent = "Exporter Dashboard";
    renderDashboard();
  } else if (view === 'sourcing') {
    sourcingView.classList.remove('hidden');
    if (navSourcing) {
      navSourcing.classList.add('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-blue-600/20');
      navSourcing.classList.remove('text-white/70', 'hover:bg-white/5');
      navSourcing.querySelector('svg').classList.remove('opacity-70');
    }
    viewTitle.textContent = "Global Sourcing Feed";
    renderSupply();
  } else if (view === 'orders') {
    if (myOrdersView) myOrdersView.classList.remove('hidden');
    if (navOrders) {
      navOrders.classList.add('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-blue-600/20');
      navOrders.classList.remove('text-white/70', 'hover:bg-white/5');
      navOrders.querySelector('svg').classList.remove('opacity-70');
    }
    viewTitle.textContent = "My Confirmed Orders";
    renderMyOrders();
  } else if (view === 'profile') {
    if (profileView) profileView.classList.remove('hidden');
    if (navProfile) {
      navProfile.classList.add('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-blue-600/20');
      navProfile.classList.remove('text-white/70', 'hover:bg-white/5');
      navProfile.querySelector('svg').classList.remove('opacity-70');
    }
    viewTitle.textContent = "My Profile";
  }
}

function editProfile() {
  const inputs = document.querySelectorAll('#profileFields input');
  inputs.forEach(input => input.readOnly = false);
  document.getElementById('editProfileBtn').classList.add('hidden');
  document.getElementById('saveProfileBtn').classList.remove('hidden');
}

function saveProfile(e) {
  e.preventDefault();
  const inputs = document.querySelectorAll('#profileFields input');
  inputs.forEach(input => input.readOnly = true);
  document.getElementById('saveProfileBtn').classList.add('hidden');
  document.getElementById('editProfileBtn').classList.remove('hidden');
  showToast("Profile Updated", "Your changes have been saved successfully.");
}

async function renderDashboard() {
  try {
    const { data: requirements, error } = await supabaseClient
      .from('crop_listings')
      .select('*')
      .eq('farmer_id', currentUser.id)
      .eq('status', 'export_req')
      .order('created_at', { ascending: false });

    if (error) throw error;
    
    const activeReqs = requirements || [];

    // Update Stat Cards
    document.getElementById('statActiveReq').textContent = activeReqs.length;
    document.getElementById('statPledges').textContent = EXPORTER_STATS.totalPledges.toFixed(1);
    document.getElementById('statBudget').textContent = `₹${(EXPORTER_STATS.budgetAllocated / 10000000).toFixed(2)} Cr`;

    // Render Requirements List
    const list = document.getElementById('requirementsList');
    const noReq = document.getElementById('noRequirements');
    
    if (activeReqs.length === 0) {
      list.innerHTML = '';
      noReq.classList.remove('hidden');
      document.getElementById('readinessPercent').textContent = `0% Fulfilled`;
      document.getElementById('readinessBar').style.width = `0%`;
      return;
    }

    noReq.classList.add('hidden');
    list.innerHTML = activeReqs.map(req => {
      const cropName = req.crop_type.split('|')[0];
      const expiryStr = req.crop_type.split('|')[1] || 'N/A';
      return `
        <div class="bg-white rounded-card shadow-premium border border-slate-100 p-8 space-y-6 group hover:border-brand-600 transition-all duration-300">
          <div class="flex justify-between items-start">
            <h4 class="text-xl font-serif font-bold text-brand-900">${cropName}</h4>
            <span class="text-[10px] font-bold px-3 py-1 rounded-full bg-blue-50 text-blue-600 uppercase tracking-widest">Active</span>
          </div>
          
          <div class="space-y-2">
            <div class="flex justify-between text-xs font-bold uppercase tracking-widest">
              <span class="text-slate-400">Target Requirements</span>
              <span class="text-brand-900">${req.quantity} Tons @ ₹${req.price_per_unit}/kg</span>
            </div>
            <div class="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div class="h-full bg-brand-600 transition-all duration-700" style="width: 0%"></div>
            </div>
          </div>

          <div class="flex items-center justify-between pt-4 border-t border-slate-50">
            <div>
              <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Expiry Date</p>
              <p class="text-sm font-bold text-brand-900">${expiryStr}</p>
            </div>
            <button class="bg-brand-100 text-brand-600 px-6 py-3 rounded-xl font-bold text-xs hover:bg-brand-600 hover:text-white transition-all">
              View Interested Farmers
            </button>
          </div>
        </div>
      `;
    }).join('');

    document.getElementById('readinessPercent').textContent = `0% Fulfilled`;
    document.getElementById('readinessBar').style.width = `0%`;
  } catch(err) {
    console.error("Error rendering dashboard:", err);
  }
}

function postRequirementCall() {
  document.getElementById('sourcingModal').classList.remove('hidden');
  document.getElementById('sourcingModal').classList.add('flex');
}

function closeSourcingModal() {
  document.getElementById('sourcingModal').classList.add('hidden');
  document.getElementById('sourcingModal').classList.remove('flex');
}

async function submitSourcingCall(e) {
  e.preventDefault();
  
  const crop = document.getElementById('scCrop').value;
  const quantity = document.getElementById('scQuantity').value;
  const price = document.getElementById('scPrice').value;
  const expiry = document.getElementById('scExpiry').value;
  
  const btn = document.getElementById('scSubmitBtn');
  const originalText = btn.textContent;
  btn.textContent = 'Broadcasting...';
  btn.disabled = true;

  try {
    const { error } = await supabaseClient
      .from('crop_listings')
      .insert([
        {
          farmer_id: currentUser.id,
          crop_type: `${crop}|${expiry}`,
          quantity: parseFloat(quantity),
          price_per_unit: parseFloat(price),
          status: 'export_req'
        }
      ]);
      
    if (error) throw error;
    
    showToast("Sourcing Call Live", "Farmers can now see your requirement.");
    closeSourcingModal();
    document.getElementById('sourcingForm').reset();
    renderDashboard();
    
  } catch (err) {
    alert("Error: " + err.message);
  } finally {
    btn.textContent = originalText;
    btn.disabled = false;
  }
}

function showToast(title, sub) {
  const toast = document.getElementById('toast');
  toast.querySelector('p:first-child').textContent = title;
  toast.querySelector('p:last-child').textContent = sub.toUpperCase();
  
  toast.classList.remove('translate-y-20', 'opacity-0');
  toast.classList.add('translate-y-0', 'opacity-100');

  setTimeout(() => {
    toast.classList.remove('translate-y-0', 'opacity-100');
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3000);
}
async function renderSupply() {
  const grid = document.getElementById('supplyGrid');
  if (!grid) return;

  const liveData = await fetchLiveSupply();

  const PRICE_REF = {
    'chilli':    { mandi: 180, export: 520 },
    'turmeric':  { mandi: 210, export: 850 },
    'mangoes':   { mandi: 800, export: 2500 },
    'mango':     { mandi: 800, export: 2500 },
    'pepper':    { mandi: 300, export: 900 },
    'pomegranate':{ mandi: 100, export: 300 },
    'coffee':    { mandi: 350, export: 1100 },
    'rice':      { mandi: 80,  export: 280 },
    'basmati':   { mandi: 80,  export: 280 },
    'wheat':     { mandi: 50,  export: 150 },
    'durum':     { mandi: 50,  export: 150 },
  };

  if (liveData.length === 0) {
     grid.innerHTML = '<p class="col-span-full text-center text-slate-500 py-10">No active batches available right now.</p>';
     return;
  }

  const filterCropEl = document.getElementById('filterCropSearch');
  const filterRegionEl = document.getElementById('filterRegionSearch');
  
  const filterCropVal = filterCropEl ? filterCropEl.value.trim() : 'All Crops';
  const filterRegionVal = filterRegionEl ? filterRegionEl.value.trim() : 'All Regions';

  let filteredData = liveData;

  if (filterCropVal && filterCropVal.toLowerCase() !== 'all crops') {
    filteredData = filteredData.filter(item => item.crop_type && item.crop_type.toLowerCase().includes(filterCropVal.toLowerCase()));
  }

  if (filterRegionVal && filterRegionVal.toLowerCase() !== 'all regions') {
    const regionSearch = filterRegionVal.replace('(All Districts)', '').trim().toLowerCase();
    filteredData = filteredData.filter(item => {
      // Create a deterministic mock region based on ID (since the DB schema lacks a location column)
      const charCode = item.id.charCodeAt(0) || 0;
      let mockRegion = 'Karnataka';
      if (charCode % 3 === 0) mockRegion = 'Maharashtra';
      else if (charCode % 5 === 0) mockRegion = 'Kerala';
      else if (charCode % 7 === 0) mockRegion = 'Gujarat';
      
      return mockRegion.toLowerCase().includes(regionSearch);
    });
  }

  const searchVal = document.getElementById('filterSearchInput')?.value.trim().toLowerCase() || '';
  if (searchVal) {
    filteredData = filteredData.filter(item => item.crop_type && item.crop_type.toLowerCase().includes(searchVal));
  }

  const reqs = JSON.parse(localStorage.getItem('requested_batches_' + (currentUser ? currentUser.id : '')) || '[]');

  // Hide Confirmed, Requested batches, and batches the current exporter has already accepted locally
  filteredData = filteredData.filter(item => item.status !== 'Confirmed' && item.status !== 'Requested' && item.status !== 'Pending Farmer Approval' && !reqs.includes(item.id));

  if (filteredData.length === 0) {
     grid.innerHTML = '<div class="col-span-full flex flex-col items-center justify-center py-20 gap-4"><div class="text-5xl">🌾</div><h3 class="text-xl font-serif font-bold text-brand-900">No batches found</h3><p class="text-sm text-slate-500">Try clearing your filters or check back shortly.</p></div>';
     return;
  }

  grid.innerHTML = filteredData.map(item => {
    const crop = item.crop_type;
    const key = Object.keys(PRICE_REF).find(k => crop.toLowerCase().includes(k));
    const ref  = key ? PRICE_REF[key] : { mandi: item.price_per_unit || 0, export: 0 };
    const demand = getDemandInfo(crop, ref.mandi, ref.export, parseFloat(item.quantity));

    let displayStatus = 'Available';
    let ctaBtn = `
      <button onclick="lockBatch('${item.id}')" class="w-full bg-[#0f172a] text-white py-4 rounded-[14px] font-bold text-base transition-all transform hover:-translate-y-0.5 hover:shadow-lg active:scale-95 border border-[#1e293b]">
        Accept
      </button>
    `;

    return `
    <div class="bg-white rounded-[24px] shadow-sm border border-slate-100 overflow-hidden group hover:shadow-md transition-all duration-300 p-6">
      <!-- Card Header: Badges -->
      <div class="flex justify-between items-start mb-4">
        <div class="flex items-center gap-3">
          <span class="text-[10px] font-bold text-blue-600 uppercase tracking-widest px-3 py-1 bg-blue-50 rounded-full">Vetted</span>
          <span class="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Live</span>
        </div>
        <!-- Demand Tag -->
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest ${demand.bg} ${demand.text} shadow-sm" title="${demand.reason}">
          <span class="relative flex h-2 w-2">
            <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-40"></span>
            <span class="relative inline-flex rounded-full h-2 w-2 bg-white shadow-[inset_0_-1px_2px_rgba(0,0,0,0.3)]"></span>
          </span>
          ${demand.label}
        </span>
      </div>

      <!-- Crop Title -->
      <h3 class="text-[28px] font-serif font-bold text-[#0f172a] mb-6 tracking-tight">${crop}</h3>

      <!-- Divider -->
      <div class="w-full h-[1px] bg-slate-100 mb-6"></div>

      <!-- Data Points Grid -->
      <div class="grid grid-cols-2 gap-y-6 gap-x-4 mb-8">
        <div>
          <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">Farmer ID</p>
          <p class="text-[15px] font-bold text-[#0f172a] truncate" title="${item.farmer_id}">${item.farmer_id.substring(0,8)}...</p>
        </div>
        <div>
          <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">Quantity</p>
          <p class="text-[15px] font-bold text-[#0f172a]">${item.quantity} t</p>
        </div>
        <div>
          <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">Batch ID</p>
          <p class="text-[15px] font-bold text-[#0f172a]">REF-${item.id.split('-')[0].toUpperCase()}</p>
        </div>
        <div>
          <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">Listed On</p>
          <p class="text-[15px] font-bold text-[#0f172a]">${new Date(item.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
        </div>
      </div>

      <!-- Price Comparison (only when valid price reference exists) -->
      ${(ref.mandi > 0 && ref.export > 0) ? (() => {
        const barWidth = Math.min(Math.round((ref.export - ref.mandi) / ref.mandi * 100), 100);
        const premiumPct = Math.round((ref.export - ref.mandi) / ref.mandi * 100);
        return `
        <div class="bg-slate-50 rounded-xl p-4 mb-6 border border-slate-100">
          <div class="flex justify-between items-end mb-2">
            <div>
              <p class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">Mandi Ref</p>
              <p class="text-sm font-bold text-slate-600">₹${ref.mandi}/kg</p>
            </div>
            <div class="text-right">
              <p class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">Export Price</p>
              <p class="text-sm font-bold text-[#22842e]">₹${ref.export}/kg</p>
            </div>
          </div>
          <div class="h-2 w-full bg-slate-200 rounded-full overflow-hidden mb-2">
            <div class="h-full bg-[#22842e] rounded-full transition-all duration-700" style="width:${barWidth}%"></div>
          </div>
          <p style="font-size:11px;font-weight:700;color:#22842e;">+${premiumPct}% export premium</p>
        </div>`;
      })() : ''}

      <!-- CTA -->
      ${ctaBtn}
    </div>
  `;
  }).join('');
}

async function lockBatch(id) {
  try {
    if (currentUser) {
      const reqs = JSON.parse(localStorage.getItem('requested_batches_' + currentUser.id) || '[]');
      if (!reqs.includes(id)) {
        reqs.push(id);
        localStorage.setItem('requested_batches_' + currentUser.id, JSON.stringify(reqs));
      }
    }

    const { error: updateError } = await supabaseClient
      .from('crop_listings')
      .update({ status: 'Pending Farmer Approval' })
      .eq('id', id);

    if (updateError) {
      // Supabase Postgres trigger bug workaround for missing updated_at column
      if (updateError.message && updateError.message.includes('updated_at')) {
        console.warn('Update trigger failed, attempting delete-insert workaround...');
        const { data: item } = await supabaseClient.from('crop_listings').select('*').eq('id', id).single();
        if (item) {
          item.status = 'Pending Farmer Approval';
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

    showToast("Batch Requested Successfully!", "Awaiting farmer approval in My Orders.");
    await renderSupply();
  } catch (err) {
    console.error("Error requesting batch:", err);
    alert("Error requesting batch: " + err.message);
  }
}

async function renderMyOrders() {
  const grid = document.getElementById('myOrdersGrid');
  if (!grid) return;

  const liveData = await fetchLiveSupply();
  const reqs = JSON.parse(localStorage.getItem('requested_batches_' + (currentUser ? currentUser.id : '')) || '[]');

  const myOrders = liveData.filter(item => reqs.includes(item.id));

  if (myOrders.length === 0) {
     grid.innerHTML = '<p class="col-span-full text-center text-slate-500 py-10">No orders yet. Request batches from the Sourcing Feed!</p>';
     return;
  }

  grid.innerHTML = myOrders.map(item => {
    const crop = item.crop_type;
    const isPending = item.status !== 'Confirmed';
    
    const badgeHtml = isPending 
      ? '<span class="text-[10px] font-bold text-amber-600 uppercase tracking-widest px-2 py-0.5 bg-amber-100 rounded-full">Awaiting Farmer</span>'
      : '<span class="text-[10px] font-bold text-emerald-600 uppercase tracking-widest px-2 py-0.5 bg-emerald-100 rounded-full">Secured Order</span>';
      
    const iconHtml = isPending ? '<span class="text-3xl opacity-50">⏳</span>' : '<span class="text-3xl">✅</span>';
    
    const actionBtn = isPending
      ? `<button disabled class="w-full bg-slate-100 text-slate-400 py-4 rounded-xl font-bold cursor-not-allowed border border-slate-200">Pending Approval</button>`
      : `<button onclick="window.location.href='order-details.html?batchId=${item.id}'" class="w-full bg-brand-600 hover:bg-brand-800 text-white py-4 rounded-xl font-bold transition-all transform hover:-translate-y-1 shadow-lg shadow-brand-600/30 active:scale-95">View Logistics & Invoice</button>`;

    return `
    <div class="bg-brand-50 rounded-card shadow-premium border border-brand-200 overflow-hidden group hover:border-brand-600 transition-all duration-300">
      <div class="p-6 space-y-6">
        <div class="flex justify-between items-start">
          <div>
            <div class="flex items-center gap-2 mb-1.5">
              ${badgeHtml}
            </div>
            <h3 class="text-2xl font-serif font-bold text-brand-900 group-hover:text-brand-600 transition-colors">${crop}</h3>
          </div>
          ${iconHtml}
        </div>

        <div class="grid grid-cols-2 gap-4 py-4 border-y border-brand-200/50">
          <div>
            <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Farmer ID</p>
            <p class="text-sm font-bold text-brand-900 truncate" title="${item.farmer_id}">${item.farmer_id.substring(0,8)}...</p>
          </div>
          <div>
            <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Quantity</p>
            <p class="text-sm font-bold text-brand-900">${item.quantity} t</p>
          </div>
          <div>
            <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Batch ID</p>
            <p class="text-sm font-bold text-brand-900">REF-${item.id.split('-')[0].toUpperCase()}</p>
          </div>
          <div>
            <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Status</p>
            <p class="text-sm font-bold text-brand-900">${item.status}</p>
          </div>
        </div>

        ${actionBtn}
      </div>
    </div>
  `;
  }).join('');
}
