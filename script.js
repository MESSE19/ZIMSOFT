/* ============================================================
   FHS Analytics Mobile — script.js
   Connects to Supabase production database (read-only analytics)
   Works on GitHub Pages (static hosting, no server needed)
   ============================================================ */

// ---- Supabase Config (same as desktop syncService.js) ----
const SUPABASE_URL     = "https://hogsuxkialcddmdvmeee.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhvZ3N1eGtpYWxjZGRtZHZtZWVlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc0NTIzNjIsImV4cCI6MjA5MzAyODM2Mn0.UeUsr4sS4a8wx0RwayHZA6toOODJO-4K6sXQqtGA62U";

// The supabase-js UMD build on CDN exposes the global as window.supabase (object with createClient)
const _supa = window.supabase || window.Supabase;
if (!_supa || !_supa.createClient) {
    document.addEventListener('DOMContentLoaded', () => {
        showToast('ERROR: Supabase library failed to load. Check your internet connection.', 'error', 8000);
    });
}
const db = _supa ? _supa.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// ---- Local System Users (default credentials from desktop main.js) ----
// These are the users seeded on every new desktop install.
// The Supabase users table may be empty since desktop uses local SQLite auth.
const SYSTEM_USERS = [
    { id: 1, username: 'THOVE',    password: 'admin123',   role: 'Admin',         campus_id: 'All' },
    { id: 2, username: 'ZIMSOFT',  password: '202030',     role: 'Admin',         campus_id: 'All' },
    { id: 3, username: 'MNUCUBE',  password: 'admin123',   role: 'Admin',         campus_id: 'All' },
    { id: 4, username: 'admin',    password: 'admin123',   role: 'Admin',         campus_id: 'All' },
    { id: 5, username: 'manager',  password: 'manager123', role: 'Campus Manager',campus_id: 'Premier' },
    { id: 6, username: 'clerk',    password: 'clerk123',   role: 'Sales Clerk',   campus_id: 'Premier' }
];

// ---- State ----
let currentUser        = null;
let financialChart     = null;
let autoRefreshTimer   = null;
const REFRESH_INTERVAL = 5 * 60 * 1000; // Auto-refresh every 5 minutes

// ---- DOM Ready ----
document.addEventListener('DOMContentLoaded', () => {
    // Pre-fill today in date filter
    const dateFilter = document.getElementById('txn-date-filter');
    if (dateFilter) dateFilter.value = todayString();
    setupNavigation();
    setupLoginForm();
    setupLogout();
    setupTransactionLoader();
});

// ===========================================================
// UTILITIES
// ===========================================================

function todayString() {
    return new Date().toISOString().substring(0, 10);
}

function fmt$(v) {
    return '$' + (parseFloat(v) || 0).toFixed(2);
}

function showLoading(show) {
    const el = document.getElementById('loading');
    if (!el) return;
    if (show) el.classList.remove('hidden');
    else       el.classList.add('hidden');
}

function showToast(msg, type = 'info', duration = 3000) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent  = msg;
    t.className    = `toast ${type}`;
    t.classList.remove('hidden');
    setTimeout(() => t.classList.add('hidden'), duration);
}

function setSyncBadge(state) {
    const badge = document.getElementById('sync-badge');
    const label = document.getElementById('sync-label');
    if (!badge || !label) return;
    badge.className = 'sync-badge ' + state;
    if (state === 'syncing') { label.textContent = 'Syncing…'; }
    else if (state === 'error') { label.textContent = 'Offline'; }
    else { label.textContent = 'Live'; }
}

// Supabase query wrapper with error handling
async function sbFetch(table, queryFn) {
    if (!db) return { data: [], error: new Error('Supabase not initialised') };
    try {
        let q = db.from(table).select('*');
        if (queryFn) q = queryFn(q);
        const result = await q;
        return result;
    } catch (err) {
        return { data: null, error: err };
    }
}

// ===========================================================
// LOGIN
// ===========================================================

function setupLoginForm() {
    const form = document.getElementById('login-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const u = (document.getElementById('login-username').value || '').trim();
        const p = (document.getElementById('login-password').value || '').trim();

        const errBanner = document.getElementById('login-error');
        const errMsg    = document.getElementById('login-error-msg');
        errBanner.classList.add('hidden');

        const btn = document.getElementById('login-btn');
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Checking…';
        showLoading(true);

        try {
            // 1. Check local system accounts first (always works, even offline)
            let found = SYSTEM_USERS.find(usr => usr.username === u && usr.password === p);

            // 2. Fallback: check Supabase users table (for any custom users added via desktop)
            if (!found && db) {
                const { data: cloudUsers, error } = await db
                    .from('users')
                    .select('id, username, password, role, campus_id')
                    .eq('username', u)
                    .eq('password', p)
                    .limit(1);

                if (!error && cloudUsers && cloudUsers.length > 0) {
                    found = cloudUsers[0];
                }
            }

            if (found) {
                currentUser = found;
                onLoginSuccess();
            } else {
                errMsg.textContent = 'Invalid username or password.';
                errBanner.classList.remove('hidden');
                document.getElementById('login-password').value = '';
            }
        } catch (err) {
            errMsg.textContent = 'Connection error: ' + err.message;
            errBanner.classList.remove('hidden');
        } finally {
            showLoading(false);
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> LOGIN';
        }
    });
}

function onLoginSuccess() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-layout').classList.remove('hidden');
    document.getElementById('user-avatar').textContent    = currentUser.username.charAt(0).toUpperCase();
    document.getElementById('user-name-small').textContent = currentUser.username;

    // Load initial data
    fetchDashboardData();

    // Auto-refresh
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = setInterval(() => {
        const activeView = document.querySelector('.view.active');
        if (activeView && activeView.id === 'dashboard-view') fetchDashboardData();
    }, REFRESH_INTERVAL);
}

function setupLogout() {
    const btn = document.getElementById('logout-btn');
    if (!btn) return;
    btn.addEventListener('click', () => {
        currentUser = null;
        clearInterval(autoRefreshTimer);
        document.getElementById('app-layout').classList.add('hidden');
        document.getElementById('login-screen').classList.remove('hidden');
        document.getElementById('login-form').reset();
        document.getElementById('login-error').classList.add('hidden');
        if (financialChart) { financialChart.destroy(); financialChart = null; }
    });
}

// ===========================================================
// NAVIGATION
// ===========================================================

function setupNavigation() {
    document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
            btn.classList.add('active');
            const view = document.getElementById(btn.dataset.target);
            if (view) view.classList.add('active');

            // Load data for the newly active tab
            switch (btn.dataset.target) {
                case 'dashboard-view':   fetchDashboardData();  break;
                case 'inventory-view':   fetchInventoryData();  break;
                case 'audit-view':       fetchAuditData();      break;
                case 'transactions-view': /* loaded on demand */ break;
            }
        });
    });
}

// ===========================================================
// DASHBOARD
// ===========================================================

async function fetchDashboardData() {
    setSyncBadge('syncing');
    showLoading(true);
    try {
        const today = todayString();

        // Fetch in parallel for speed
        const [salesRes, expRes, productsRes] = await Promise.all([
            db.from('sales')
              .select('id, total_amount, date, payment_method, campus_id')
              .gte('date', today + 'T00:00:00+00:00')
              .order('date', { ascending: false })
              .limit(200),

            db.from('expenses')
              .select('amount')
              .eq('expense_date', today)
              .eq('deleted', 0),

            db.from('products')
              .select('stock_level, reorder_threshold')
        ]);

        // --- Revenue & Sales ---
        const sales    = salesRes.data  || [];
        const todaySales = sales.filter(s => (s.date || '').startsWith(today));
        const dailyRev = todaySales.reduce((sum, s) => sum + (parseFloat(s.total_amount) || 0), 0);

        setEl('kpi-revenue', fmt$(dailyRev));
        setEl('kpi-sales',   todaySales.length);

        // --- Expenses ---
        const expenses = expRes.data || [];
        const dailyExp = expenses.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
        setEl('kpi-expenses', fmt$(dailyExp));

        // --- Low Stock ---
        const products = productsRes.data || [];
        const lowCount = products.filter(p => Number(p.stock_level) <= Number(p.reorder_threshold)).length;
        setEl('kpi-low-stock', lowCount);

        // --- Recent Transactions ---
        renderRecentTransactions(sales.slice(0, 8));

        // --- Chart ---
        await renderFinancialChart();

        setSyncBadge('live');
    } catch (err) {
        setSyncBadge('error');
        showToast('Failed to load data: ' + err.message, 'error');
    } finally {
        showLoading(false);
    }
}

function setEl(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
}

function renderRecentTransactions(sales) {
    const el = document.getElementById('recent-transactions-list');
    if (!el) return;
    if (!sales || sales.length === 0) {
        el.innerHTML = '<div class="list-placeholder">No transactions today.</div>';
        return;
    }
    el.innerHTML = sales.map(s => {
        const time = s.date ? new Date(s.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--';
        return `
        <div class="list-item">
            <div class="list-info">
                <div class="list-title">Sale #${s.id} &mdash; ${s.campus_id || ''}</div>
                <div class="list-sub">${time} &bull; ${s.payment_method || ''}</div>
            </div>
            <div class="list-value text-success">+${fmt$(s.total_amount)}</div>
        </div>`;
    }).join('');
}

// ===========================================================
// FINANCIAL CHART — batched single queries per dataset
// ===========================================================

async function renderFinancialChart() {
    const today = new Date();
    const labels  = [];
    const revData = [];
    const expData = [];

    // Build date range for the past 7 days
    for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        labels.push(d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }));
    }

    const startDate = new Date(today);
    startDate.setDate(startDate.getDate() - 6);
    const startStr = startDate.toISOString().substring(0, 10);

    // Single query for all sales in range
    const { data: allSales } = await db.from('sales')
        .select('total_amount, date')
        .gte('date', startStr + 'T00:00:00+00:00');

    // Single query for all expenses in range
    const { data: allExp } = await db.from('expenses')
        .select('amount, expense_date')
        .gte('expense_date', startStr)
        .eq('deleted', 0);

    for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const dateStr = d.toISOString().substring(0, 10);

        const dayRev = (allSales || [])
            .filter(s => (s.date || '').startsWith(dateStr))
            .reduce((sum, s) => sum + (parseFloat(s.total_amount) || 0), 0);
        revData.push(dayRev);

        const dayExp = (allExp || [])
            .filter(e => (e.expense_date || '').startsWith(dateStr))
            .reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
        expData.push(dayExp);
    }

    const canvas = document.getElementById('financialChart');
    if (!canvas) return;

    if (financialChart) financialChart.destroy();
    const ctx = canvas.getContext('2d');

    // Gradients
    const gradRev = ctx.createLinearGradient(0, 0, 0, 200);
    gradRev.addColorStop(0, 'rgba(0, 240, 255, 0.25)');
    gradRev.addColorStop(1, 'rgba(0, 240, 255, 0)');

    const gradExp = ctx.createLinearGradient(0, 0, 0, 200);
    gradExp.addColorStop(0, 'rgba(255, 77, 109, 0.25)');
    gradExp.addColorStop(1, 'rgba(255, 77, 109, 0)');

    financialChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [
                {
                    label: 'Revenue',
                    data: revData,
                    borderColor: '#00F0FF',
                    backgroundColor: gradRev,
                    borderWidth: 2,
                    tension: 0.35,
                    fill: true,
                    pointBackgroundColor: '#00F0FF',
                    pointRadius: 3,
                    pointHoverRadius: 5
                },
                {
                    label: 'Expenses',
                    data: expData,
                    borderColor: '#FF4D6D',
                    backgroundColor: gradExp,
                    borderWidth: 2,
                    tension: 0.35,
                    fill: true,
                    pointBackgroundColor: '#FF4D6D',
                    pointRadius: 3,
                    pointHoverRadius: 5
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { labels: { color: '#F0F4FF', font: { family: 'Inter', size: 11 }, usePointStyle: true } },
                tooltip: {
                    backgroundColor: 'rgba(10,15,29,0.92)',
                    titleColor: '#F0F4FF',
                    bodyColor: '#A0B0D0',
                    borderColor: 'rgba(0,240,255,0.2)',
                    borderWidth: 1,
                    callbacks: {
                        label: ctx => ' ' + ctx.dataset.label + ': $' + ctx.parsed.y.toFixed(2)
                    }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(255,255,255,0.04)' },
                    ticks: { color: '#A0B0D0', font: { size: 10 } }
                },
                y: {
                    grid: { color: 'rgba(255,255,255,0.04)' },
                    ticks: {
                        color: '#A0B0D0',
                        font: { size: 10 },
                        callback: v => '$' + v
                    },
                    beginAtZero: true
                }
            }
        }
    });
}

// ===========================================================
// INVENTORY / STOCK ALERTS
// ===========================================================

async function fetchInventoryData() {
    showLoading(true);
    try {
        const { data: products, error } = await db
            .from('products')
            .select('name, stock_level, reorder_threshold, campus, category, size')
            .order('stock_level', { ascending: true });

        if (error) throw error;
        const items = products || [];

        // --- Low Stock (Finished Goods) ---
        const lowStockItems = items.filter(p => Number(p.stock_level) <= Number(p.reorder_threshold));
        const lsEl = document.getElementById('low-stock-list');
        if (lsEl) {
            if (lowStockItems.length === 0) {
                lsEl.innerHTML = '<div class="list-placeholder"><i class="fa-solid fa-circle-check" style="color:var(--success)"></i> All stock healthy.</div>';
            } else {
                lsEl.innerHTML = lowStockItems.map(p => `
                <div class="list-item">
                    <div class="list-info">
                        <div class="list-title">${p.name} <small style="color:var(--text-muted)">(${p.size || '-'})</small></div>
                        <div class="list-sub">${p.campus || ''} &bull; Reorder: ${p.reorder_threshold}</div>
                    </div>
                    <div class="list-value"><span class="badge-low">${p.stock_level} left</span></div>
                </div>`).join('');
            }
        }

        // --- Raw Materials ---
        const { data: materials } = await db
            .from('raw_materials')
            .select('name, current_stock, reorder_level, unit')
            .order('current_stock', { ascending: true });

        const mats = materials || [];
        const lowMats = mats.filter(m => Number(m.current_stock) <= Number(m.reorder_level));
        const rmEl = document.getElementById('raw-materials-list');
        if (rmEl) {
            if (lowMats.length === 0) {
                rmEl.innerHTML = '<div class="list-placeholder"><i class="fa-solid fa-circle-check" style="color:var(--success)"></i> All materials healthy.</div>';
            } else {
                rmEl.innerHTML = lowMats.map(m => `
                <div class="list-item">
                    <div class="list-info">
                        <div class="list-title">${m.name}</div>
                        <div class="list-sub">Reorder at: ${m.reorder_level} ${m.unit || ''}</div>
                    </div>
                    <div class="list-value"><span class="badge-low">${parseFloat(m.current_stock).toFixed(1)} ${m.unit || ''}</span></div>
                </div>`).join('');
            }
        }

        // --- All Stock Table ---
        const tbody = document.getElementById('all-stock-tbody');
        if (tbody) {
            if (items.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" class="table-placeholder">No products found.</td></tr>';
            } else {
                tbody.innerHTML = items.map(p => {
                    const isLow = Number(p.stock_level) <= Number(p.reorder_threshold);
                    return `<tr>
                        <td>${p.name}</td>
                        <td>${p.campus || '-'}</td>
                        <td>${p.stock_level}</td>
                        <td>${isLow ? '<span class="badge-low">LOW</span>' : '<span class="badge-ok">OK</span>'}</td>
                    </tr>`;
                }).join('');
            }
        }

    } catch (err) {
        showToast('Failed to load stock data: ' + err.message, 'error');
    } finally {
        showLoading(false);
    }
}

// ===========================================================
// TRANSACTIONS (Sales + Expenses by date)
// ===========================================================

function setupTransactionLoader() {
    const btn = document.getElementById('txn-load-btn');
    if (btn) btn.addEventListener('click', fetchTransactionData);
}

async function fetchTransactionData() {
    const dateInput = document.getElementById('txn-date-filter');
    const dateStr   = dateInput ? dateInput.value : todayString();
    if (!dateStr) { showToast('Please select a date.', 'error'); return; }

    showLoading(true);
    try {
        const [salesRes, expRes] = await Promise.all([
            db.from('sales')
              .select('id, total_amount, payment_method, date, campus_id')
              .gte('date', dateStr + 'T00:00:00+00:00')
              .lte('date', dateStr + 'T23:59:59+00:00')
              .order('date', { ascending: false }),

            db.from('expenses')
              .select('id, amount, category, expense_date, campus_id, created_by')
              .eq('expense_date', dateStr)
              .eq('deleted', 0)
              .order('created_at', { ascending: false })
        ]);

        // Sales
        const sales  = salesRes.data  || [];
        const salEl  = document.getElementById('sales-list');
        if (salEl) {
            if (sales.length === 0) {
                salEl.innerHTML = '<div class="list-placeholder">No sales on this date.</div>';
            } else {
                const total = sales.reduce((s, r) => s + (parseFloat(r.total_amount) || 0), 0);
                salEl.innerHTML = `
                    <div class="list-item" style="background:rgba(0,240,255,0.05)">
                        <div class="list-info"><div class="list-title">Total Revenue</div></div>
                        <div class="list-value text-primary">${fmt$(total)}</div>
                    </div>` +
                sales.map(s => {
                    const time = new Date(s.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    return `<div class="list-item">
                        <div class="list-info">
                            <div class="list-title">Sale #${s.id} &mdash; ${s.campus_id || ''}</div>
                            <div class="list-sub">${time} &bull; ${s.payment_method || ''}</div>
                        </div>
                        <div class="list-value text-success">+${fmt$(s.total_amount)}</div>
                    </div>`;
                }).join('');
            }
        }

        // Expenses
        const exps  = expRes.data  || [];
        const expEl = document.getElementById('expenses-list');
        if (expEl) {
            if (exps.length === 0) {
                expEl.innerHTML = '<div class="list-placeholder">No expenses on this date.</div>';
            } else {
                const total = exps.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
                expEl.innerHTML = `
                    <div class="list-item" style="background:rgba(255,77,109,0.05)">
                        <div class="list-info"><div class="list-title">Total Expenses</div></div>
                        <div class="list-value text-danger">${fmt$(total)}</div>
                    </div>` +
                exps.map(e => `
                    <div class="list-item">
                        <div class="list-info">
                            <div class="list-title">${e.category || 'Uncategorised'}</div>
                            <div class="list-sub">${e.campus_id || ''} &bull; by ${e.created_by || 'N/A'}</div>
                        </div>
                        <div class="list-value text-danger">-${fmt$(e.amount)}</div>
                    </div>`).join('');
            }
        }

        setSyncBadge('live');
    } catch (err) {
        showToast('Failed to load transactions: ' + err.message, 'error');
        setSyncBadge('error');
    } finally {
        showLoading(false);
    }
}

// ===========================================================
// AUDIT LOG
// ===========================================================

async function fetchAuditData() {
    showLoading(true);
    const aEl = document.getElementById('audit-log-list');

    try {
        const { data: logs, error } = await db
            .from('audit_logs')
            .select('id, action, target_table, record_id, timestamp, user_id')
            .order('timestamp', { ascending: false })
            .limit(50);

        if (error) throw error;

        if (!aEl) return;

        if (!logs || logs.length === 0) {
            aEl.innerHTML = '<div class="list-placeholder">No audit entries found.</div>';
            return;
        }

        aEl.innerHTML = logs.map(l => {
            // timestamp stored as BigInt (unix ms) or as ISO string
            let timeStr = '--';
            if (l.timestamp) {
                const ts = Number(l.timestamp);
                timeStr  = isNaN(ts) || ts < 1e10
                    ? new Date(l.timestamp).toLocaleString()     // ISO string
                    : new Date(ts).toLocaleString();             // Unix ms integer
            }
            return `<div class="list-item">
                <div class="list-info">
                    <div class="list-title text-primary">${l.action || 'ACTION'} <span style="color:var(--text-muted)">on</span> ${l.target_table || ''}</div>
                    <div class="list-sub">${timeStr} &bull; Record #${l.record_id || '?'} &bull; User #${l.user_id || '?'}</div>
                </div>
            </div>`;
        }).join('');

    } catch (err) {
        if (aEl) aEl.innerHTML = '<div class="list-placeholder">Audit log not available: ' + err.message + '</div>';
    } finally {
        showLoading(false);
    }
}
