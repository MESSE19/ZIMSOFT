/* ============================================================
   FHS Analytics Mobile — script.js
   Developer: Zimsoft Dev Studios | +263777056345
   Connects to Supabase production database (read-only analytics)
   Works on GitHub Pages (static hosting, no server needed)
   ============================================================ */

// ---- Supabase Config (same credentials as desktop syncService.js) ----
const SUPABASE_URL     = "https://hogsuxkialcddmdvmeee.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhvZ3N1eGtpYWxjZGRtZHZtZWVlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc0NTIzNjIsImV4cCI6MjA5MzAyODM2Mn0.UeUsr4sS4a8wx0RwayHZA6toOODJO-4K6sXQqtGA62U";

// Supabase UMD CDN exposes global as window.supabase
const _supaLib = window.supabase || window.Supabase;
const db = (_supaLib && _supaLib.createClient)
    ? _supaLib.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null;

// ---- System Users (seeded by desktop main.js — Supabase users table may be empty) ----
const SYSTEM_USERS = [
    { id: 1, username: 'THOVE',   password: 'admin123',   role: 'Admin',          campus_id: 'All'     },
    { id: 2, username: 'ZIMSOFT', password: '202030',     role: 'Admin',          campus_id: 'All'     },
    { id: 3, username: 'MNUCUBE', password: 'admin123',   role: 'Admin',          campus_id: 'All'     },
    { id: 4, username: 'admin',   password: 'admin123',   role: 'Admin',          campus_id: 'All'     },
    { id: 5, username: 'manager', password: 'manager123', role: 'Campus Manager', campus_id: 'Premier' },
    { id: 6, username: 'clerk',   password: 'clerk123',   role: 'Sales Clerk',    campus_id: 'Premier' }
];

// ---- App State ----
let currentUser    = null;
let financialChart = null;
let autoRefTimer   = null;
const AUTO_REFRESH = 5 * 60 * 1000; // 5 minutes

// ================================================================
// DOM READY
// ================================================================
document.addEventListener('DOMContentLoaded', () => {
    if (!db) {
        showToast('Supabase library failed to load. Check your internet.', 'error', 10000);
    }
    const dateFilter = document.getElementById('txn-date-filter');
    if (dateFilter) dateFilter.value = todayStr();

    setupLoginForm();
    setupLogout();
    setupNavigation();
    setupTransactionLoader();
    setupForceSync();
});

// ================================================================
// UTILITIES
// ================================================================
function todayStr()       { return new Date().toISOString().substring(0, 10); }
function fmt$(v)          { return '$' + (parseFloat(v) || 0).toFixed(2); }
function setEl(id, val)   { const e = document.getElementById(id); if (e) e.textContent = val; }
function placeholder(id, html) {
    const e = document.getElementById(id);
    if (e) e.innerHTML = `<div class="list-placeholder">${html}</div>`;
}

function showLoading(show) {
    const el = document.getElementById('loading');
    if (!el) return;
    el.classList.toggle('hidden', !show);
}

function showToast(msg, type = 'info', duration = 3500) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className   = `toast ${type}`;
    t.classList.remove('hidden');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('hidden'), duration);
}

function setSyncBadge(state, label) {
    const badge = document.getElementById('sync-badge');
    const lbl   = document.getElementById('sync-label');
    if (!badge || !lbl) return;
    badge.className = 'sync-badge ' + state;
    lbl.textContent = label || (state === 'syncing' ? 'Syncing…' : state === 'error' ? 'Offline' : 'Live');
}

/** Format a raw timestamp from audit_logs (stored as Unix ms integer) */
function formatAuditTime(ts) {
    if (!ts) return '—';
    const n = Number(ts);
    // If it looks like a Unix ms integer (> year 2000 in ms = > 9.4e11), use it directly
    if (!isNaN(n) && n > 946684800000) {
        return new Date(n).toLocaleString();
    }
    // Otherwise try as ISO string
    const d = new Date(ts);
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString();
}

// ================================================================
// AUTHENTICATION
// ================================================================
function setupLoginForm() {
    const form = document.getElementById('login-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const u = (document.getElementById('login-username').value || '').trim();
        const p = (document.getElementById('login-password').value || '').trim();

        const errBanner = document.getElementById('login-error');
        const errMsg    = document.getElementById('login-error-msg');
        if (errBanner) errBanner.classList.add('hidden');

        const btn = document.getElementById('login-btn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Checking…'; }
        showLoading(true);

        try {
            // 1. Check local system users (always works, even offline)
            let found = SYSTEM_USERS.find(usr => usr.username === u && usr.password === p);

            // 2. Fallback: check Supabase users table for custom accounts
            if (!found && db) {
                const { data: cloudUsers, error } = await db
                    .from('users')
                    .select('id, username, password, role, campus_id')
                    .eq('username', u)
                    .eq('password', p)
                    .limit(1);
                if (!error && cloudUsers && cloudUsers.length > 0) found = cloudUsers[0];
            }

            if (found) {
                currentUser = found;
                onLoginSuccess();
            } else {
                if (errMsg) errMsg.textContent = 'Invalid username or password.';
                if (errBanner) errBanner.classList.remove('hidden');
                const pwEl = document.getElementById('login-password');
                if (pwEl) pwEl.value = '';
            }
        } catch (err) {
            if (errMsg) errMsg.textContent = 'Connection error: ' + err.message;
            if (errBanner) errBanner.classList.remove('hidden');
        } finally {
            showLoading(false);
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> LOGIN'; }
        }
    });
}

function onLoginSuccess() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-layout').classList.remove('hidden');
    setEl('user-avatar',    currentUser.username.charAt(0).toUpperCase());
    setEl('user-name-small', currentUser.username);

    // Setup Campus Selector for Admin
    const campusSelect = document.getElementById('mobile-campus-select');
    if (campusSelect) {
        if (currentUser.role === 'Admin') {
            campusSelect.classList.remove('hidden');
            campusSelect.value = currentUser.campus_id || 'All';
            campusSelect.addEventListener('change', (e) => {
                currentUser.campus_id = e.target.value;
                const active = document.querySelector('.view.active');
                if (active) {
                    switch(active.id) {
                        case 'dashboard-view':    fetchDashboardData();    break;
                        case 'inventory-view':    fetchInventoryData();    break;
                        case 'audit-view':        fetchAuditData();        break;
                        case 'transactions-view': fetchTransactionData();  break;
                        case 'supply-chain-view': fetchSupplyChainData();  break;
                    }
                }
            });
        } else {
            campusSelect.classList.add('hidden');
        }
    }

    // Load initial data
    fetchDashboardData();

    // Auto-refresh
    clearInterval(autoRefTimer);
    autoRefTimer = setInterval(() => {
        const active = document.querySelector('.view.active');
        if (active && active.id === 'dashboard-view') fetchDashboardData();
    }, AUTO_REFRESH);
}

function setupLogout() {
    const btn = document.getElementById('logout-btn');
    if (!btn) return;
    btn.addEventListener('click', () => {
        currentUser = null;
        clearInterval(autoRefTimer);
        document.getElementById('app-layout').classList.add('hidden');
        document.getElementById('login-screen').classList.remove('hidden');
        document.getElementById('login-form').reset();
        const eb = document.getElementById('login-error');
        if (eb) eb.classList.add('hidden');
        if (financialChart) { financialChart.destroy(); financialChart = null; }
    });
}

// ================================================================
// NAVIGATION
// ================================================================
function setupNavigation() {
    document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
            btn.classList.add('active');
            const view = document.getElementById(btn.dataset.target);
            if (view) view.classList.add('active');

            switch (btn.dataset.target) {
                case 'dashboard-view':    fetchDashboardData();    break;
                case 'inventory-view':    fetchInventoryData();    break;
                case 'audit-view':        fetchAuditData();        break;
                case 'transactions-view': /* on-demand */          break;
                case 'supply-chain-view': fetchSupplyChainData();  break;
            }
        });
    });
}

// ================================================================
// FORCE SYNC
// ================================================================
function setupForceSync() {
    const btn = document.getElementById('force-sync-btn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Syncing…';
        setSyncBadge('syncing');
        showLoading(true);

        try {
            // Re-fetch whichever tab is active
            const active = document.querySelector('.view.active');
            if (!active) return;
            switch (active.id) {
                case 'dashboard-view':    await fetchDashboardData();    break;
                case 'inventory-view':    await fetchInventoryData();    break;
                case 'audit-view':        await fetchAuditData();        break;
                case 'transactions-view': await fetchTransactionData();  break;
                case 'supply-chain-view': await fetchSupplyChainData();  break;
            }
            showToast('Data refreshed successfully.', 'success');
            setSyncBadge('live');
        } catch (err) {
            showToast('Sync failed: ' + err.message, 'error');
            setSyncBadge('error');
        } finally {
            showLoading(false);
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Sync Now';
        }
    });
}

// ================================================================
// DASHBOARD
// ================================================================
async function fetchDashboardData() {
    setSyncBadge('syncing');
    showLoading(true);
    try {
        const today = todayStr();

        let salesQ = db.from('sales').select('id, total_amount, date, payment_method, campus_id').gte('date', today + 'T00:00:00+00:00').order('date', { ascending: false }).limit(200);
        let expQ   = db.from('expenses').select('amount').eq('expense_date', today).eq('deleted', 0);
        let prodQ  = db.from('products').select('stock_level, reorder_threshold, campus');

        if (currentUser.campus_id && currentUser.campus_id !== 'All') {
            salesQ = salesQ.eq('campus_id', currentUser.campus_id);
            expQ   = expQ.eq('campus_id', currentUser.campus_id);
            prodQ  = prodQ.eq('campus', currentUser.campus_id);
        }

        const [salesRes, expRes, productsRes] = await Promise.all([ salesQ, expQ, prodQ ]);

        const sales      = salesRes.data  || [];
        const todaySales = sales.filter(s => (s.date || '').startsWith(today));
        const dailyRev   = todaySales.reduce((sum, s) => sum + (parseFloat(s.total_amount) || 0), 0);
        setEl('kpi-revenue', fmt$(dailyRev));
        setEl('kpi-sales',   todaySales.length);

        const exps     = expRes.data || [];
        const dailyExp = exps.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
        setEl('kpi-expenses', fmt$(dailyExp));

        const prods    = productsRes.data || [];
        const lowCount = prods.filter(p => Number(p.stock_level) <= Number(p.reorder_threshold)).length;
        setEl('kpi-low-stock', lowCount);

        renderRecentTransactions(todaySales.slice(0, 8));
        await renderFinancialChart();

        setSyncBadge('live');
    } catch (err) {
        setSyncBadge('error');
        showToast('Dashboard error: ' + err.message, 'error');
    } finally {
        showLoading(false);
    }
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
        return `<div class="list-item">
            <div class="list-info">
                <div class="list-title">Sale #${s.id} &mdash; ${s.campus_id || ''}</div>
                <div class="list-sub">${time} &bull; ${s.payment_method || ''}</div>
            </div>
            <div class="list-value text-success">+${fmt$(s.total_amount)}</div>
        </div>`;
    }).join('');
}

// ================================================================
// FINANCIAL CHART (2 bulk queries, not 14 sequential)
// ================================================================
async function renderFinancialChart() {
    const today    = new Date();
    const labels   = [];
    const revData  = [];
    const expData  = [];
    const startDay = new Date(today);
    startDay.setDate(startDay.getDate() - 6);
    const startStr = startDay.toISOString().substring(0, 10);

    let salesQ = db.from('sales').select('total_amount, date, campus_id').gte('date', startStr + 'T00:00:00+00:00');
    let expQ   = db.from('expenses').select('amount, expense_date, campus_id').gte('expense_date', startStr).eq('deleted', 0);

    if (currentUser.campus_id && currentUser.campus_id !== 'All') {
        salesQ = salesQ.eq('campus_id', currentUser.campus_id);
        expQ   = expQ.eq('campus_id', currentUser.campus_id);
    }

    const [{ data: allSales }, { data: allExp }] = await Promise.all([ salesQ, expQ ]);

    for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const ds = d.toISOString().substring(0, 10);
        labels.push(d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }));
        revData.push((allSales || []).filter(s => (s.date||'').startsWith(ds)).reduce((x,s)=>x+(parseFloat(s.total_amount)||0),0));
        expData.push((allExp  || []).filter(e => (e.expense_date||'').startsWith(ds)).reduce((x,e)=>x+(parseFloat(e.amount)||0),0));
    }

    const canvas = document.getElementById('financialChart');
    if (!canvas) return;
    if (financialChart) financialChart.destroy();
    const ctx = canvas.getContext('2d');

    const gRev = ctx.createLinearGradient(0,0,0,200);
    gRev.addColorStop(0,'rgba(0,240,255,0.25)'); gRev.addColorStop(1,'rgba(0,240,255,0)');
    const gExp = ctx.createLinearGradient(0,0,0,200);
    gExp.addColorStop(0,'rgba(255,77,109,0.25)'); gExp.addColorStop(1,'rgba(255,77,109,0)');

    financialChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [
                { label: 'Revenue', data: revData, borderColor: '#00F0FF', backgroundColor: gRev,  borderWidth: 2, tension: 0.35, fill: true, pointBackgroundColor:'#00F0FF', pointRadius:3 },
                { label: 'Expenses',data: expData, borderColor: '#FF4D6D', backgroundColor: gExp,  borderWidth: 2, tension: 0.35, fill: true, pointBackgroundColor:'#FF4D6D', pointRadius:3 }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { labels: { color: '#F0F4FF', font: { family:'Inter', size:11 }, usePointStyle: true } },
                tooltip: {
                    backgroundColor: 'rgba(10,15,29,0.92)', titleColor:'#F0F4FF', bodyColor:'#A0B0D0',
                    borderColor: 'rgba(0,240,255,0.2)', borderWidth: 1,
                    callbacks: { label: c => ' ' + c.dataset.label + ': $' + c.parsed.y.toFixed(2) }
                }
            },
            scales: {
                x: { grid:{color:'rgba(255,255,255,0.04)'}, ticks:{color:'#A0B0D0', font:{size:10}} },
                y: { grid:{color:'rgba(255,255,255,0.04)'}, beginAtZero:true,
                     ticks:{color:'#A0B0D0', font:{size:10}, callback: v => '$'+v} }
            }
        }
    });
}

// ================================================================
// INVENTORY / STOCK ALERTS
// ================================================================
async function fetchInventoryData() {
    showLoading(true);
    try {
        let prodQ = db.from('products').select('name, stock_level, reorder_threshold, campus, size').order('stock_level', { ascending: true });
        
        if (currentUser.campus_id && currentUser.campus_id !== 'All') {
            prodQ = prodQ.eq('campus', currentUser.campus_id);
        }

        const [{ data: products, error: pe }, { data: materials }] = await Promise.all([
            prodQ,
            db.from('raw_materials').select('name, current_stock, reorder_level, unit').order('current_stock', { ascending: true })
        ]);

        if (pe) throw pe;

        // Low Stock Finished Goods
        const items   = products  || [];
        const lowFG   = items.filter(p => Number(p.stock_level) <= Number(p.reorder_threshold));
        const lsEl    = document.getElementById('low-stock-list');
        if (lsEl) {
            lsEl.innerHTML = lowFG.length === 0
                ? '<div class="list-placeholder"><i class="fa-solid fa-circle-check" style="color:var(--success)"></i> All finished stock healthy.</div>'
                : lowFG.map(p => `<div class="list-item">
                    <div class="list-info">
                        <div class="list-title">${p.name}${p.size ? ' <small style="color:var(--text-muted);">('+p.size+')</small>' : ''}</div>
                        <div class="list-sub">${p.campus||''} &bull; Reorder ≤ ${p.reorder_threshold}</div>
                    </div>
                    <div class="list-value"><span class="badge-low">${p.stock_level} left</span></div>
                </div>`).join('');
        }

        // Low Stock Raw Materials
        const mats    = materials || [];
        const lowRM   = mats.filter(m => Number(m.current_stock) <= Number(m.reorder_level));
        const rmEl    = document.getElementById('raw-materials-list');
        if (rmEl) {
            rmEl.innerHTML = lowRM.length === 0
                ? '<div class="list-placeholder"><i class="fa-solid fa-circle-check" style="color:var(--success)"></i> All raw materials healthy.</div>'
                : lowRM.map(m => `<div class="list-item">
                    <div class="list-info">
                        <div class="list-title">${m.name}</div>
                        <div class="list-sub">Reorder at: ${m.reorder_level} ${m.unit||''}</div>
                    </div>
                    <div class="list-value"><span class="badge-low">${parseFloat(m.current_stock).toFixed(1)} ${m.unit||''}</span></div>
                </div>`).join('');
        }

        // All Stock Table
        const tbody = document.getElementById('all-stock-tbody');
        if (tbody) {
            tbody.innerHTML = items.length === 0
                ? '<tr><td colspan="4" class="table-placeholder">No products found.</td></tr>'
                : items.map(p => {
                    const low = Number(p.stock_level) <= Number(p.reorder_threshold);
                    return `<tr>
                        <td>${p.name}</td>
                        <td>${p.campus||'-'}</td>
                        <td>${p.stock_level}</td>
                        <td>${low ? '<span class="badge-low">LOW</span>' : '<span class="badge-ok">OK</span>'}</td>
                    </tr>`;
                }).join('');
        }

    } catch (err) {
        showToast('Stock error: ' + err.message, 'error');
    } finally {
        showLoading(false);
    }
}

// ================================================================
// TRANSACTIONS
// ================================================================
function setupTransactionLoader() {
    const btn = document.getElementById('txn-load-btn');
    if (btn) btn.addEventListener('click', fetchTransactionData);
}

async function fetchTransactionData() {
    const di = document.getElementById('txn-date-filter');
    const ds = di ? di.value : todayStr();
    if (!ds) { showToast('Please select a date.', 'error'); return; }

    showLoading(true);
    try {
        let salesQ = db.from('sales').select('id, total_amount, payment_method, date, campus_id').gte('date', ds + 'T00:00:00+00:00').lte('date', ds + 'T23:59:59+00:00').order('date', { ascending: false });
        let expQ   = db.from('expenses').select('id, amount, category, expense_date, campus_id, created_by').eq('expense_date', ds).eq('deleted', 0);

        if (currentUser.campus_id && currentUser.campus_id !== 'All') {
            salesQ = salesQ.eq('campus_id', currentUser.campus_id);
            expQ   = expQ.eq('campus_id', currentUser.campus_id);
        }

        const [salesRes, expRes] = await Promise.all([ salesQ, expQ ]);

        const sales = salesRes.data || [];
        const salEl = document.getElementById('sales-list');
        if (salEl) {
            if (sales.length === 0) {
                salEl.innerHTML = '<div class="list-placeholder">No sales on this date.</div>';
            } else {
                const total = sales.reduce((s,r) => s+(parseFloat(r.total_amount)||0), 0);
                salEl.innerHTML =
                    `<div class="list-item" style="background:rgba(0,240,255,0.05);">
                        <div class="list-info"><div class="list-title">Total Revenue</div></div>
                        <div class="list-value text-primary">${fmt$(total)}</div>
                    </div>` +
                    sales.map(s => {
                        const t = new Date(s.date).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
                        return `<div class="list-item">
                            <div class="list-info">
                                <div class="list-title">Sale #${s.id} &mdash; ${s.campus_id||''}</div>
                                <div class="list-sub">${t} &bull; ${s.payment_method||''}</div>
                            </div>
                            <div class="list-value text-success">+${fmt$(s.total_amount)}</div>
                        </div>`;
                    }).join('');
            }
        }

        const exps  = expRes.data || [];
        const expEl = document.getElementById('expenses-list');
        if (expEl) {
            if (exps.length === 0) {
                expEl.innerHTML = '<div class="list-placeholder">No expenses on this date.</div>';
            } else {
                const total = exps.reduce((s,e) => s+(parseFloat(e.amount)||0), 0);
                expEl.innerHTML =
                    `<div class="list-item" style="background:rgba(255,77,109,0.05);">
                        <div class="list-info"><div class="list-title">Total Expenses</div></div>
                        <div class="list-value text-danger">${fmt$(total)}</div>
                    </div>` +
                    exps.map(e => `<div class="list-item">
                        <div class="list-info">
                            <div class="list-title">${e.category||'Uncategorised'}</div>
                            <div class="list-sub">${e.campus_id||''} &bull; by ${e.created_by||'N/A'}</div>
                        </div>
                        <div class="list-value text-danger">-${fmt$(e.amount)}</div>
                    </div>`).join('');
            }
        }

        setSyncBadge('live');
    } catch (err) {
        showToast('Transactions error: ' + err.message, 'error');
        setSyncBadge('error');
    } finally {
        showLoading(false);
    }
}

// ================================================================
// AUDIT LOG — Updated to match new desktop schema:
// audit_logs: id, user_id, username TEXT, action, target_table,
//             record_id, timestamp (Unix ms INT), sync_status
// ================================================================
async function fetchAuditData() {
    showLoading(true);
    const aEl = document.getElementById('audit-log-list');
    if (aEl) aEl.innerHTML = '<div class="list-placeholder"><i class="fa-solid fa-spinner fa-spin"></i> Loading audit log…</div>';

    try {
        if (!db) throw new Error('Database connection not available.');

        // Fetch all columns just to be safe. Fallback between timestamp and event_time.
        const { data: logs, error } = await db
            .from('audit_logs')
            .select('*')
            .order('id', { ascending: false })
            .limit(100);

        if (error) throw error;

        if (!aEl) return;

        if (!logs || logs.length === 0) {
            aEl.innerHTML = '<div class="list-placeholder">No audit entries found.<br><small>Actions on the desktop app will appear here after syncing.</small></div>';
            return;
        }

        aEl.innerHTML = logs.map(l => {
            const who     = l.username || ('User #' + (l.user_id || '?'));
            const ts      = l.event_time || l.timestamp;
            const when    = formatAuditTime(ts);
            const action  = l.action  || 'ACTION';
            const table   = l.target_table || '—';
            const recId   = l.record_id != null ? `#${l.record_id}` : '';

            // Color-code actions
            let actionColor = 'var(--primary)';
            if (['DELETE','REMOVE'].includes(action)) actionColor = 'var(--danger)';
            else if (['ADD','CREATE','INSERT'].includes(action)) actionColor = 'var(--success)';
            else if (['UPDATE','EDIT','MODIFY'].includes(action)) actionColor = 'var(--warning)';
            else if (['LOGIN','LOGOUT'].includes(action)) actionColor = 'var(--secondary)';

            return `<div class="list-item">
                <div class="list-info">
                    <div class="list-title">
                        <span style="color:${actionColor};font-weight:700;">${action}</span>
                        <span style="color:var(--text-muted)"> on </span>
                        <span style="color:var(--primary);">${table}</span>
                        ${recId ? `<span style="color:var(--text-muted);font-size:11px;"> ${recId}</span>` : ''}
                    </div>
                    <div class="list-sub">
                        <i class="fa-solid fa-user" style="font-size:10px;"></i> ${who}
                        &bull; ${when}
                    </div>
                </div>
            </div>`;
        }).join('');

    } catch (err) {
        if (aEl) aEl.innerHTML = `<div class="list-placeholder">
            <i class="fa-solid fa-circle-exclamation" style="color:var(--danger)"></i>
            Audit log error: ${err.message}<br>
            <small>Make sure the desktop app has synced with Supabase.</small>
        </div>`;
    } finally {
        showLoading(false);
    }
}

// ================================================================
// SUPPLY CHAIN
// ================================================================
async function fetchSupplyChainData() {
    showLoading(true);
    setSyncBadge('syncing');

    try {
        const [batchesRes, ordersRes, signoffsRes] = await Promise.all([
            db.from('production_batches').select('*').order('created_at', { ascending: false }).limit(50),
            db.from('cloth_orders').select('*').order('created_at', { ascending: false }).limit(50),
            db.from('storage_signoffs').select('*').order('signed_at', { ascending: false }).limit(50)
        ]);

        const bEl = document.getElementById('production-batches-list');
        if (bEl) {
            const batches = batchesRes.data || [];
            bEl.innerHTML = batches.length === 0
                ? '<div class="list-placeholder">No production batches found.</div>'
                : batches.map(b => {
                    const statusColors = { planned:'var(--text-muted)', in_progress:'var(--primary)', completed:'var(--success)', rejected:'var(--danger)' };
                    const col = statusColors[b.status] || '#fff';
                    return `<div class="list-item">
                        <div class="list-info">
                            <div class="list-title">${b.batch_number}</div>
                            <div class="list-sub">${b.production_date || '-'} &bull; Planned: ${b.quantity_planned} &bull; Produced: ${b.quantity_produced || 0}</div>
                        </div>
                        <div class="list-value"><span style="color:${col}; font-size:11px; text-transform:uppercase;">${b.status}</span></div>
                    </div>`;
                }).join('');
        }

        const oEl = document.getElementById('cloth-orders-list');
        if (oEl) {
            const orders = ordersRes.data || [];
            oEl.innerHTML = orders.length === 0
                ? '<div class="list-placeholder">No cloth orders found.</div>'
                : orders.map(o => {
                    const statusColors = { pending:'var(--warning)', partially_received:'var(--primary)', completed:'var(--success)', cancelled:'var(--danger)' };
                    const col = statusColors[o.status] || '#fff';
                    return `<div class="list-item">
                        <div class="list-info">
                            <div class="list-title">${o.order_number}</div>
                            <div class="list-sub">Supplier: ${o.supplier} &bull; Date: ${o.order_date || '-'}</div>
                        </div>
                        <div class="list-value"><span style="color:${col}; font-size:11px; text-transform:uppercase;">${o.status}</span></div>
                    </div>`;
                }).join('');
        }

        const sEl = document.getElementById('storage-signoffs-list');
        if (sEl) {
            const signoffs = signoffsRes.data || [];
            sEl.innerHTML = signoffs.length === 0
                ? '<div class="list-placeholder">No sign-offs found.</div>'
                : signoffs.map(s => {
                    const time = formatAuditTime(s.signed_at);
                    return `<div class="list-item">
                        <div class="list-info">
                            <div class="list-title text-primary" style="text-transform:capitalize;">${s.action} - ${s.reference_type}</div>
                            <div class="list-sub">Qty: ${s.quantity} &bull; ${s.from_location || '-'} <i class="fa-solid fa-arrow-right"></i> ${s.to_location || '-'}</div>
                        </div>
                        <div class="list-value text-muted" style="font-size:10px; font-weight:normal; text-align:right;">
                            ${time}<br>${s.signed_by}
                        </div>
                    </div>`;
                }).join('');
        }

        setSyncBadge('live');
    } catch (err) {
        showToast('Supply Chain error: ' + err.message, 'error');
        setSyncBadge('error');
    } finally {
        showLoading(false);
    }
}

