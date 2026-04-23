/* ============================================================
   AgriBridge – script.js
   Handles: UI interactions, SPA Routing, and Supabase Integration
   ============================================================ */

// ── CONFIG ──────────────────────────────────────────────────
// SUPABASE: Replace with your project values
const SUPABASE_URL = 'https://xuwweaiavwobijczghod.supabase.co';
// WARNING: You must replace this placeholder with your actual Supabase Anon Key!
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh1d3dlYWlhdndvYmlqY3pnaG9kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2OTEwNTQsImV4cCI6MjA5MjI2NzA1NH0.OXl4ynvhusmMi045TAt67LJtZcwMQ0u_ZngB4sybdQc';

// Initialize client (will fail if anon key is invalid)
let supabaseClient;
if (window.supabase) {
  try {
    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  } catch (e) {
    console.error("Supabase Init Error:", e);
  }
}

// ── GLOBAL STATE ─────────────────────────────────────────────
let currentUser = null;
let currentUserRole = null;
let authMode = 'signup'; // 'signup' or 'login'
let targetRole = 'farmer'; // 'farmer' or 'exporter'

// ── SPA ROUTING & UI TOGGLES ─────────────────────────────────
const landingView = document.getElementById('landing-view');
const dashboardView = document.getElementById('dashboard-view');
const farmerDashboard = document.getElementById('farmer-dashboard');
const exporterDashboard = document.getElementById('exporter-dashboard');
const authModal = document.getElementById('authModal');
const authErrorMsg = document.getElementById('authErrorMsg');
const rolePickerModal = document.getElementById('rolePickerModal');

function showLanding() {
  landingView.style.display = 'block';
  dashboardView.style.display = 'none';
  window.scrollTo(0, 0);
}

function showDashboard(role) {
  if (role === 'farmer') {
    window.location.href = 'farmer-dashboard.html';
    return;
  }
  
  if (role === 'exporter') {
    window.location.href = 'exporter_dashboard.html';
    return;
  }

  // Fallback for old SPA logic (if any)
  landingView.style.display = 'none';
  dashboardView.style.display = 'block';
  window.scrollTo(0, 0);
}

// ── ROLE PICKER MODAL LOGIC ──────────────────────────────────
let pendingRole = null; // role chosen in picker before auth modal opens

function openRolePickerModal(mode = 'signup') {
  authMode = mode;
  // Reset state
  pendingRole = null;
  const continueBtn = document.getElementById('rolePickerContinueBtn');
  continueBtn.disabled = true;
  document.getElementById('roleFarmerBtn').classList.remove('selected');
  document.getElementById('roleExporterBtn').classList.remove('selected');
  document.getElementById('farmerCheck').style.opacity = '0';
  document.getElementById('exporterCheck').style.opacity = '0';
  rolePickerModal.classList.add('active');
}

function closeRolePickerModal() {
  rolePickerModal.classList.remove('active');
}

function selectRole(role) {
  pendingRole = role;
  const farmerBtn   = document.getElementById('roleFarmerBtn');
  const exporterBtn = document.getElementById('roleExporterBtn');
  const farmerCheck  = document.getElementById('farmerCheck');
  const exporterCheck = document.getElementById('exporterCheck');
  const continueBtn  = document.getElementById('rolePickerContinueBtn');

  if (role === 'farmer') {
    farmerBtn.classList.add('selected');
    exporterBtn.classList.remove('selected');
    farmerCheck.style.opacity  = '1';
    exporterCheck.style.opacity = '0';
  } else {
    exporterBtn.classList.add('selected');
    farmerBtn.classList.remove('selected');
    exporterCheck.style.opacity = '1';
    farmerCheck.style.opacity   = '0';
  }
  continueBtn.disabled = false;
}

function continueWithRole() {
  if (!pendingRole) return;
  closeRolePickerModal();
  openAuthModal(authMode, pendingRole);
}

// ── AUTH MODAL LOGIC ─────────────────────────────────────────
function openAuthModal(mode, role) {
  authMode = mode;
  targetRole = role;

  document.getElementById('authRoleSpan').textContent = role === 'farmer' ? 'Farmer' : 'Exporter/Buyer';
  document.getElementById('authEmail').value = '';
  document.getElementById('authPassword').value = '';
  authErrorMsg.textContent = '';

  updateAuthUI();
  authModal.classList.add('active');
}

function closeAuthModal() {
  authModal.classList.remove('active');
}

function toggleAuthMode() {
  authMode = authMode === 'signup' ? 'login' : 'signup';
  updateAuthUI();
}

function updateAuthUI() {
  const title = document.getElementById('authModalTitle');
  const btn = document.getElementById('authSubmitBtn');
  const toggleText = document.getElementById('authToggleText');
  const toggleLink = document.getElementById('authToggleLink');

  if (authMode === 'signup') {
    title.textContent = 'Sign Up';
    btn.textContent = 'Create Account';
    toggleText.textContent = 'Already have an account?';
    toggleLink.textContent = 'Log In';
  } else {
    title.textContent = 'Log In';
    btn.textContent = 'Log In';
    toggleText.textContent = 'Don\'t have an account?';
    toggleLink.textContent = 'Sign Up';
  }
}

// ── SUPABASE AUTH ────────────────────────────────────────────
async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!supabaseClient) {
    authErrorMsg.textContent = "Supabase client not initialized. Check your Anon Key.";
    return;
  }

  const email = document.getElementById('authEmail').value;
  const password = document.getElementById('authPassword').value;
  const btn = document.getElementById('authSubmitBtn');

  btn.disabled = true;
  btn.textContent = 'Loading...';
  authErrorMsg.textContent = '';

  try {
    let result;
    if (authMode === 'signup') {
      result = await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data: { role: targetRole }
        }
      });
    } else {
      result = await supabaseClient.auth.signInWithPassword({
        email,
        password
      });
    }

    if (result.error) throw result.error;

    // Auth success - state change listener will handle routing
    closeAuthModal();

  } catch (error) {
    authErrorMsg.textContent = error.message;
  } finally {
    btn.disabled = false;
    updateAuthUI(); // Reset button text
  }
}

async function logout() {
  if (supabaseClient) await supabaseClient.auth.signOut();
  showLanding();
}

// Listen for Auth State Changes
if (supabaseClient) {
  supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if (session) {
      currentUser = session.user;
      // Get role from user metadata, default to targetRole if missing
      currentUserRole = currentUser.user_metadata?.role || targetRole;

      // Update UI for logged in user
      document.querySelector('.nav-actions').innerHTML =
        `<button class="btn btn-primary" onclick="showDashboard('${currentUserRole}')">Go to Dashboard</button>`;

      // Auto-redirect to dashboard if we just signed in via modal
      if (authModal.classList.contains('active') || landingView.style.display === 'none' || !landingView.style.display) {
        showDashboard(currentUserRole);
      }
    } else {
      currentUser = null;
      currentUserRole = null;

      document.querySelector('.nav-actions').innerHTML = `
        <a href="#" onclick="openRolePickerModal('login')" class="btn btn-ghost">Log In</a>
        <a href="#cta" class="btn btn-primary">Sign Up Free</a>
      `;
      showLanding();
    }
  });
}

// ── LEGACY DATABASE LOGIC REMOVED ──────────────────────────────

// ── LANDING PAGE SCRIPTS (PREVIOUS UI LOGIC) ─────────────────

const navbar = document.getElementById('navbar');
const navLinks = document.querySelectorAll('.nav-link');
const hamburger = document.getElementById('hamburger');
const navLinksList = document.getElementById('navLinks');

window.addEventListener('scroll', () => {
  if (window.scrollY > 40) navbar.classList.add('scrolled');
  else navbar.classList.remove('scrolled');
  highlightActiveSection();
});

function highlightActiveSection() {
  if (landingView.style.display === 'none') return;
  const sections = landingView.querySelectorAll('section[id]');
  let current = '';
  sections.forEach(sec => {
    const top = sec.offsetTop - 100;
    if (window.scrollY >= top) current = sec.id;
  });
  navLinks.forEach(link => {
    link.classList.remove('active');
    if (link.getAttribute('href') === `#${current}`) link.classList.add('active');
  });
}

if (hamburger) {
  hamburger.addEventListener('click', () => {
    navLinksList.classList.toggle('open');
    const spans = hamburger.querySelectorAll('span');
    if (navLinksList.classList.contains('open')) {
      spans[0].style.transform = 'translateY(7px) rotate(45deg)';
      spans[1].style.opacity = '0';
      spans[2].style.transform = 'translateY(-7px) rotate(-45deg)';
    } else {
      spans.forEach(s => { s.style.transform = ''; s.style.opacity = ''; });
    }
  });
}

document.querySelectorAll('.nav-link').forEach(link => {
  link.addEventListener('click', () => {
    if (navLinksList) navLinksList.classList.remove('open');
    if (hamburger) {
      hamburger.querySelectorAll('span').forEach(s => { s.style.transform = ''; s.style.opacity = ''; });
    }
  });
});

const fadeObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
      fadeObserver.unobserve(entry.target);
    }
  });
}, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
document.querySelectorAll('.fade-up').forEach(el => fadeObserver.observe(el));

const statNumbers = document.querySelectorAll('.stat-number');
function animateCount(el) {
  const target = parseInt(el.dataset.count, 10);
  const duration = 1800;
  const start = performance.now();
  function step(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(eased * target);
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}
const counterObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      animateCount(entry.target);
      counterObserver.unobserve(entry.target);
    }
  });
}, { threshold: 0.5 });
statNumbers.forEach(el => counterObserver.observe(el));

document.querySelectorAll('a[href^="#"]').forEach(link => {
  link.addEventListener('click', function (e) {
    const targetId = this.getAttribute('href');
    if (targetId === '#') return;
    const target = document.querySelector(targetId);
    if (!target || landingView.style.display === 'none') return;
    e.preventDefault();
    const offset = navbar.offsetHeight + 16;
    const top = target.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top, behavior: 'smooth' });
  });
});

(function init() {
  highlightActiveSection();
  if (SUPABASE_ANON_KEY === 'YOUR_SUPABASE_ANON_KEY') {
    console.info('%c[AgriBridge] Supabase Anon Key missing! Add it in script.js', 'color: red; font-weight: bold;');
  }
})();
