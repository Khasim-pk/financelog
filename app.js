/* ════════════════════════════════════════════════════════════
   FinanceLog — app.js  v1.2
   Main application logic for the Telegram Mini App
════════════════════════════════════════════════════════════ */

// ─── Category Definitions ──────────────────────────────────────────────────────

const EXPENSE_CATS = [
    { id: 'bills', icon: '🧾', name: 'Bills & commitments', legacy: ['bills', 'emi'] },
    { id: 'groceries', icon: '🛒', name: 'Groceries & household', legacy: ['groceries'] },
    { id: 'food', icon: '🍽️', name: 'Food', legacy: ['food', 'snacks'] },
    { id: 'travel', icon: '🚗', name: 'Travel & transport', legacy: ['fuel', 'travel'] },
    { id: 'medical', icon: '💊', name: 'Health', legacy: ['medical'] },
    { id: 'shopping', icon: '🛍️', name: 'Shopping & personal', legacy: ['shopping'] },
    { id: 'subscriptions', icon: '📺', name: 'Subscriptions & entertainment', legacy: ['subscriptions', 'entertainment'] },
    { id: 'misc', icon: '📦', name: 'Other', legacy: ['misc'] },
];
const LEGACY_CATS = [{ id: 'emi', icon: '🧾', name: 'Bills & commitments' }, { id: 'snacks', icon: '🍽️', name: 'Food' }, { id: 'entertainment', icon: '📺', name: 'Subscriptions & entertainment' }, { id: 'fuel', icon: '🚗', name: 'Travel & transport' }];
const ALL_CATS = [...EXPENSE_CATS, ...LEGACY_CATS];

// ─── App State ─────────────────────────────────────────────────────────────────

let db;                          // Supabase client
let authUser = null;
let currentType = 'expense';
let selectedCat = null;       // selected category id
let selectedPay = 'UPI';      // 'UPI' | 'Cash' | 'Credit Card'
let currentFilter = 'week';     // 'week' | 'month' | 'pick'
let summaryMonth = new Date(); // month shown in Summary
let monthlyBudget = 0;          // stored monthly budget amount
let weeklyBudget = 0;          // stored weekly budget amount
let selectedEMIIcon = '🏠';      // currently selected icon in Add EMI form

// ─── Initialise ────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {

    // Tell Telegram the app is ready and expand to full height
    if (window.Telegram?.WebApp) {
        window.Telegram.WebApp.ready();
        window.Telegram.WebApp.expand();
    }

    // Create Supabase client (credentials come from config.js)
    db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    const { data: { session } } = await db.auth.getSession();
    if (session?.user) {
        startApp(session.user);
    } else {
        showAuth();
    }
    db.auth.onAuthStateChange((_event, session) => {
        if (session?.user) startApp(session.user);
        else showAuth();
    });
});

function showAuth() {
    authUser = null;
    document.getElementById('auth-screen').style.display = 'grid';
    document.querySelector('.app').style.display = 'none';
    document.querySelector('.bottom-nav').style.display = 'none';
}

function startApp(user) {
    if (authUser?.id === user.id) return;
    authUser = user;
    document.getElementById('auth-screen').style.display = 'none';
    document.querySelector('.app').style.display = '';
    document.querySelector('.bottom-nav').style.display = '';

    // Set date picker to today
    document.getElementById('date-input').value = todayStr();

    // Render the initial category grid
    renderCatGrid();

    // Load saved budget from DB
    loadBudget();

    // Run EMI auto-deduction on startup
    runEMIAutoDeduct();
}

async function signIn(event) {
    event.preventDefault();
    const button = document.getElementById('auth-submit');
    const errorEl = document.getElementById('auth-error');
    button.disabled = true;
    errorEl.textContent = '';
    const { error } = await db.auth.signInWithPassword({
        email: document.getElementById('auth-email').value.trim(),
        password: document.getElementById('auth-password').value,
    });
    button.disabled = false;
    if (error) errorEl.textContent = error.message;
}

async function signOut() {
    await db.auth.signOut();
}

// ─── Utility Helpers ───────────────────────────────────────────────────────────

/** Format a Date object as local YYYY-MM-DD */
function localDateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

/** Returns today as local YYYY-MM-DD */
function todayStr() {
    return localDateStr(new Date());
}

/** Format a number as Indian currency: ₹1,23,456 */
function inr(amount) {
    return '₹' + Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Format a date string (YYYY-MM-DD) as "31 Oct 2026" */
function fmtDate(str) {
    const d = new Date(str + 'T00:00:00');
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Return "October 2026" style label for a Date object */
function monthLabel(d) {
    return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

/** Return "16 Oct" style short label */
function shortDateLabel(d) {
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

let toastTimer = null;

/** Show a brief toast message at the bottom */
function toast(msg, ms = 2200) {
    const el = document.getElementById('toast');
    if (!el) return;

    if (window.Telegram?.WebApp?.HapticFeedback) {
        window.Telegram.WebApp.HapticFeedback.notificationOccurred('success');
    }

    el.textContent = msg;
    el.classList.add('show');

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        el.classList.remove('show');
    }, ms);
}

// ─── View Navigation ───────────────────────────────────────────────────────────

function showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(`${name}-view`).classList.add('active');

    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(`nav-${name}`).classList.add('active');

    if (name === 'history') loadHistory();
    if (name === 'summary') loadSummary();
    if (name === 'track') loadTrack();
}

// ─── Home — Quick Add ──────────────────────────────────────────────────────────

function setType(type) {
    currentType = type;
    selectedCat = null;

    document.getElementById('btn-expense').classList.toggle('active', type === 'expense');
    document.getElementById('btn-income').classList.toggle('active', type === 'income');

    document.getElementById('payment-section').style.display =
        type === 'expense' ? 'block' : 'none';

    renderCatGrid();
}

function renderCatGrid() {
    const cats = EXPENSE_CATS;
    const grid = document.getElementById('category-grid');
    grid.innerHTML = cats.map(c => `
        <div class="cat-item ${selectedCat === c.id ? 'selected' : ''}"
             onclick="pickCat('${c.id}')">
            <div class="cat-icon">${c.icon}</div>
            <div class="cat-name">${c.name}</div>
        </div>
    `).join('');
}

function pickCat(id) {
    selectedCat = id;
    renderCatGrid();
}

function setPayment(btn) {
    selectedPay = btn.dataset.pay;
    document.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
}

async function saveTransaction() {
    const amount = parseFloat(document.getElementById('amount-input').value);
    const date = document.getElementById('date-input').value;
    const notes = document.getElementById('notes-input').value.trim();

    if (!amount || amount <= 0) { toast('⚠️ Please enter a valid amount'); return; }
    if (!selectedCat) { toast('⚠️ Please select a category'); return; }
    if (!date) { toast('⚠️ Please pick a date'); return; }

    const record = {
        owner_id: authUser.id,
        type: 'expense',
        amount: amount,
        category: selectedCat,
        payment_mode: selectedPay === 'Credit Card' ? 'CC' : selectedPay,
        expense_class: document.getElementById('expense-class')?.value || 'regular',
        notes: notes || null,
        date: date,
    };

    const btn = document.getElementById('save-btn');
    btn.textContent = 'Saving…';
    btn.disabled = true;

    const { error } = await db.from('transactions').insert([record]);

    btn.textContent = 'Save';
    btn.disabled = false;

    if (error) {
        console.error('Save error:', error);
        toast('❌ Failed to save. Please try again.');
        return;
    }

    document.getElementById('amount-input').value = '';
    document.getElementById('notes-input').value = '';
    document.getElementById('date-input').value = todayStr();
    selectedCat = null;
    renderCatGrid();

    toast('✅ Saved successfully!');
}

// ─── Budget / Limits Settings ──────────────────────────────────────────────────

async function loadBudget() {
    const { data } = await db
        .from('budget_settings')
        .select('monthly_budget, weekly_budget')
        .eq('id', 1)
        .single();

    if (data) {
        monthlyBudget = parseFloat(data.monthly_budget) || 0;
        weeklyBudget = parseFloat(data.weekly_budget) || 0;
    }
}

function openBudgetSettings() {
    document.getElementById('budget-input').value = monthlyBudget > 0 ? monthlyBudget : '';
    document.getElementById('weekly-budget-input').value = weeklyBudget > 0 ? weeklyBudget : '';
    document.getElementById('budget-modal').style.display = 'flex';
}

function closeBudgetSettings() {
    document.getElementById('budget-modal').style.display = 'none';
}

async function saveBudget() {
    const monthly = parseFloat(document.getElementById('budget-input').value);
    const weekly = parseFloat(document.getElementById('weekly-budget-input').value);

    if (!monthly || monthly <= 0) { toast('⚠️ Enter a valid monthly limit'); return; }
    if (!weekly || weekly <= 0) { toast('⚠️ Enter a valid weekly limit'); return; }

    const { error } = await db.from('budget_settings').upsert({
        id: 1,
        owner_id: authUser.id,
        monthly_budget: monthly,
        weekly_budget: weekly,
        updated_at: new Date().toISOString(),
    });

    if (error) { toast('❌ Failed to save limits'); return; }

    monthlyBudget = monthly;
    weeklyBudget = weekly;
    closeBudgetSettings();
    toast('✅ Limits updated!');

    // Refresh Track view if it's active
    const trackView = document.getElementById('track-view');
    if (trackView && trackView.classList.contains('active')) loadTrack();
}

// ─── History View ──────────────────────────────────────────────────────────────

function setFilter(btn) {
    currentFilter = btn.dataset.filter;

    document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');

    const picker = document.getElementById('month-picker');
    picker.style.display = currentFilter === 'pick' ? 'block' : 'none';

    if (currentFilter !== 'pick') loadHistory();
}

async function loadHistory() {
    const list = document.getElementById('history-list');
    list.innerHTML = '<p class="loading-state">Loading…</p>';

    const now = new Date();
    let from, to;

    if (currentFilter === 'week') {
        const day = now.getDay();
        const diff = day === 0 ? -6 : 1 - day;
        const mon = new Date(now);
        mon.setDate(now.getDate() + diff);
        from = mon.toISOString().split('T')[0];
        to = todayStr();

    } else if (currentFilter === 'month') {
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        from = `${y}-${m}-01`;
        to = todayStr();

    } else {
        const val = document.getElementById('month-picker').value;
        if (!val) {
            list.innerHTML = '<p class="empty-state">Select a month above</p>';
            return;
        }
        const [y, m] = val.split('-');
        const last = new Date(Number(y), Number(m), 0).getDate();
        from = `${y}-${m}-01`;
        to = `${y}-${m}-${String(last).padStart(2, '0')}`;
    }

    const { data, error } = await db
        .from('transactions')
        .select('*')
        .gte('date', from)
        .lte('date', to)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false });

    if (error) {
        list.innerHTML = '<p class="empty-state">Failed to load. Check your connection.</p>';
        return;
    }
    if (!data || data.length === 0) {
        list.innerHTML = '<p class="empty-state">No transactions found for this period.</p>';
        return;
    }

    list.innerHTML = data.map(t => {
        const cat = ALL_CATS.find(c => c.id === t.category);
        const isExp = t.type === 'expense';
        const meta = [t.payment_mode, t.notes].filter(Boolean).join(' · ');
        return `
        <div class="txn-item" id="txn-${t.id}">
            <div class="txn-emoji">${cat?.icon ?? '💰'}</div>
            <div class="txn-body">
                <div class="txn-cat">${cat?.name ?? t.category}</div>
                ${meta ? `<div class="txn-meta">${meta}</div>` : ''}
            </div>
            <div class="txn-right">
                <div class="txn-amount ${isExp ? 'expense' : 'income'}">
                    ${isExp ? '-' : '+'}${inr(t.amount)}
                </div>
                <div class="txn-date">${fmtDate(t.date)}</div>
            </div>
            <button class="del-btn" onclick="deleteTxn('${t.id}')">🗑️</button>
        </div>`;
    }).join('');
}

async function deleteTxn(id) {
    if (!confirm('Delete this transaction?')) return;

    const { error } = await db.from('transactions').delete().eq('id', id);
    if (error) { toast('❌ Delete failed'); return; }

    document.getElementById(`txn-${id}`)?.remove();

    const list = document.getElementById('history-list');
    if (list && !list.querySelector('.txn-item')) {
        list.innerHTML = '<p class="empty-state">No transactions found for this period.</p>';
    }
    toast('🗑️ Deleted');
}

// ─── Summary View ──────────────────────────────────────────────────────────────

function shiftMonth(dir) {
    summaryMonth.setMonth(summaryMonth.getMonth() + dir);
    loadSummary();
}

async function loadSummary() {
    document.getElementById('summary-month-label').textContent = monthLabel(summaryMonth);

    const y = summaryMonth.getFullYear();
    const m = String(summaryMonth.getMonth() + 1).padStart(2, '0');
    const last = new Date(y, summaryMonth.getMonth() + 1, 0).getDate();
    const from = `${y}-${m}-01`;
    const to = `${y}-${m}-${String(last).padStart(2, '0')}`;

    const { data, error } = await db
        .from('transactions')
        .select('*')
        .gte('date', from)
        .lte('date', to);

    if (error) return;

    const expenses = (data || []).filter(t => t.type === 'expense');

    const totalExp = expenses.reduce((s, t) => s + parseFloat(t.amount), 0);
    document.getElementById('total-spent').textContent = inr(totalExp);

    renderBudgetBar(totalExp);
    renderCategoryBreakdown(expenses, totalExp);
    renderPaymentBreakdown(expenses, y, summaryMonth.getMonth());
}

function renderBudgetBar(totalExp) {
    const box = document.getElementById('budget-box');
    if (monthlyBudget <= 0) { box.style.display = 'none'; return; }
    box.style.display = 'block';

    const pct = Math.min((totalExp / monthlyBudget) * 100, 100);
    const fill = document.getElementById('budget-fill');
    fill.style.width = pct + '%';
    fill.className = 'budget-fill' + (pct >= 90 ? ' danger' : pct >= 70 ? ' warn' : '');

    document.getElementById('budget-ratio').textContent =
        `${inr(totalExp)} / ${inr(monthlyBudget)}`;

    const alert = document.getElementById('budget-alert');
    alert.style.display = pct >= 90 ? 'block' : 'none';
}

function renderCategoryBreakdown(expenses, totalExp) {
    const el = document.getElementById('category-breakdown');

    const catMap = {};
    expenses.forEach(t => {
        const cat = [...EXPENSE_CATS, ...LEGACY_CATS].find(c => c.id === t.category || c.legacy?.includes(t.category));
        const id = cat?.id || t.category;
        catMap[id] = (catMap[id] || 0) + parseFloat(t.amount);
    });

    const sorted = Object.entries(catMap).sort((a, b) => b[1] - a[1]);

    if (sorted.length === 0) {
        el.innerHTML = '<p class="empty-state" style="padding:16px 0">No expenses this month</p>';
        return;
    }

    el.innerHTML = sorted.map(([id, amt]) => {
        const cat = EXPENSE_CATS.find(c => c.id === id);
        const pct = totalExp > 0 ? ((amt / totalExp) * 100).toFixed(1) : '0.0';
        return `
        <div class="sum-item">
            <div class="sum-icon">${cat?.icon ?? '📦'}</div>
            <div class="sum-info">
                <div class="sum-name">${cat?.name ?? id}</div>
                <div class="mini-track">
                    <div class="mini-fill" style="width:${pct}%"></div>
                </div>
            </div>
            <div class="sum-right">
                <div class="sum-amount">${inr(amt)}</div>
                <div class="sum-pct">${pct}%</div>
            </div>
        </div>`;
    }).join('');
}

// ─── Payment Mode Breakdown (with CC Billing Cycle) ───────────────────────────

/** Build 16th-to-15th billing cycle metadata ending in (endYear, endMonthIdx) */
function getCCCycle(endYear, endMonthIdx) {
    const start = new Date(endYear, endMonthIdx - 1, 16);
    const end = new Date(endYear, endMonthIdx, 15);
    const key = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}`;
    return {
        key,
        startStr: localDateStr(start),
        endStr: localDateStr(end),
        label: `${shortDateLabel(start)} – ${shortDateLabel(end)}`,
    };
}

/** Map a YYYY-MM-DD transaction date to its 16th-to-15th billing cycle */
function getCCCycleForDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return d >= 16 ? getCCCycle(y, m) : getCCCycle(y, m - 1);
}

async function renderPaymentBreakdown(expenses, calYear, calMonthIdx) {
    const el = document.getElementById('payment-breakdown');

    // Separate CC and non-CC expenses from the calendar month
    const nonCC = expenses.filter(t => !['Credit Card', 'CC'].includes(t.payment_mode));
    const payMap = {};
    nonCC.forEach(t => {
        if (t.payment_mode) {
            payMap[t.payment_mode] = (payMap[t.payment_mode] || 0) + parseFloat(t.amount);
        }
    });

    const icons = { 'UPI': '📱', 'Cash': '💵' };
    const rows = Object.entries(payMap)
        .sort((a, b) => b[1] - a[1])
        .map(([mode, amt]) => `
        <div class="pay-item">
            <div class="pay-name">${icons[mode] ?? ''} ${mode}</div>
            <div class="pay-amount">${inr(amt)}</div>
        </div>`);

    // ── Credit Card billing cycle block (16th → 15th) ──────────────────────
    const now = new Date();
    const todayY = now.getFullYear();
    const todayM = now.getMonth();
    const todayD = now.getDate();
    const isCurrentMonth = (calYear === todayY && calMonthIdx === todayM);

    const ccRows = [];

    if (isCurrentMonth) {
        // On current month: show all un-cleared closed bills + the in-progress cycle
        const inProgressCycle = getCCCycle(todayY, todayD >= 16 ? todayM + 1 : todayM);

        const [txRes, clearedRes] = await Promise.all([
            db.from('transactions')
                .select('amount, date')
                .eq('type', 'expense')
                .in('payment_mode', ['Credit Card', 'CC'])
                .lte('date', inProgressCycle.endStr),
            db.from('cc_bills')
                .select('cycle_key')
                .eq('is_cleared', true),
        ]);

        if (clearedRes.error) {
            console.warn('cc_bills lookup failed:', clearedRes.error.message);
        }

        const clearedKeys = new Set((clearedRes.data || []).map(r => r.cycle_key));
        const cycleMap = {};

        (txRes.data || []).forEach(t => {
            const cycle = getCCCycleForDate(t.date);
            if (!cycleMap[cycle.key]) {
                cycleMap[cycle.key] = { cycle, total: 0 };
            }
            cycleMap[cycle.key].total += parseFloat(t.amount);
        });

        // Closed cycles (ended on or before the 15th prior to inProgressCycle)
        const closedBills = Object.values(cycleMap)
            .filter(({ cycle, total }) =>
                cycle.key < inProgressCycle.key &&
                total > 0 &&
                !clearedKeys.has(cycle.key)
            )
            .sort((a, b) => a.cycle.key.localeCompare(b.cycle.key));

        closedBills.forEach(({ cycle, total }) => {
            ccRows.push(`
            <div class="cc-bill-row" id="cc-bill-${cycle.key}">
                <span class="cc-bill-label">Bill: ${cycle.label}</span>
                <div class="cc-bill-right">
                    <span class="cc-bill-amount">${inr(total)}</span>
                    <button class="cc-clear-btn" onclick="clearCCBill('${cycle.key}', '${cycle.startStr}', '${cycle.endStr}', '${cycle.label}', this)">Clear</button>
                </div>
            </div>`);
        });

        const inProgressTotal = cycleMap[inProgressCycle.key]?.total || 0;
        if (inProgressTotal > 0) {
            ccRows.push(`
            <div class="cc-bill-row next">
                <span class="cc-bill-label">Current: ${inProgressCycle.label}</span>
                <div class="cc-bill-right">
                    <span class="cc-bill-amount">${inr(inProgressTotal)}</span>
                </div>
            </div>`);
        }
    } else {
        // Past/other months: show only that month's 16th-to-15th cycle total
        const cycle = getCCCycle(calYear, calMonthIdx);
        const { data: ccData } = await db
            .from('transactions')
            .select('amount')
            .eq('type', 'expense')
            .in('payment_mode', ['Credit Card', 'CC'])
            .gte('date', cycle.startStr)
            .lte('date', cycle.endStr);

        const billTotal = (ccData || []).reduce((s, t) => s + parseFloat(t.amount), 0);
        if (billTotal > 0) {
            ccRows.push(`
            <div class="cc-bill-row">
                <span class="cc-bill-label">Bill: ${cycle.label}</span>
                <div class="cc-bill-right">
                    <span class="cc-bill-amount">${inr(billTotal)}</span>
                </div>
            </div>`);
        }
    }

    // Discard stale render if the user navigated to another month mid-fetch
    if (calYear !== summaryMonth.getFullYear() || calMonthIdx !== summaryMonth.getMonth()) {
        return;
    }

    const ccHTML = ccRows.length > 0 ? `
        <div class="pay-item cc-bill-item">
            <div class="cc-bill-section">
                <div class="cc-bill-header">💳 Credit Card</div>
                ${ccRows.join('<div class="cc-bill-divider"></div>')}
            </div>
        </div>` : '';

    if (rows.length === 0 && !ccHTML) {
        el.innerHTML = '<p class="empty-state" style="padding:16px 0 24px">No data</p>';
        return;
    }

    el.innerHTML = rows.join('') + ccHTML;
}

async function clearCCBill(cycleKey, startStr, endStr, label, btn) {
    if (!confirm(`Clear credit card bill (${label})?`)) return;

    btn.disabled = true;
    btn.textContent = 'Clearing…';

    const { error } = await db.from('cc_bills').upsert({
        owner_id: authUser.id,
        cycle_key: cycleKey,
        cycle_start: startStr,
        cycle_end: endStr,
        is_cleared: true,
        cleared_at: new Date().toISOString(),
    }, { onConflict: 'cycle_key' });

    if (error) {
        console.error('Clear CC bill error:', error);
        btn.disabled = false;
        btn.textContent = 'Clear';
        toast('❌ Failed to clear bill');
        return;
    }

    toast('✅ Bill cleared!');
    await loadSummary();
}

// ─── Track View — Limits & EMI ─────────────────────────────────────────────────

async function loadTrack() {
    renderLimits();
    loadEMIList();
}

async function renderLimits() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const last = new Date(y, now.getMonth() + 1, 0).getDate();

    // ── Monthly spend (1st → today) ──
    const { data: monthData } = await db
        .from('transactions')
        .select('amount')
        .eq('type', 'expense')
        .gte('date', `${y}-${m}-01`)
        .lte('date', todayStr());

    const monthSpent = (monthData || []).reduce((s, t) => s + parseFloat(t.amount), 0);

    // ── Weekly spend (Mon → today) ──
    const day = now.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const mon = new Date(now);
    mon.setDate(now.getDate() + diff);
    const monStr = mon.toISOString().split('T')[0];

    const { data: weekData } = await db
        .from('transactions')
        .select('amount')
        .eq('type', 'expense')
        .gte('date', monStr)
        .lte('date', todayStr());

    const weekSpent = (weekData || []).reduce((s, t) => s + parseFloat(t.amount), 0);

    // ── Render Monthly ──
    renderLimitBar({
        spent: monthSpent,
        limit: monthlyBudget,
        fillId: 'monthly-limit-fill',
        ratioId: 'monthly-limit-ratio',
        remainId: 'monthly-limit-remaining',
        label: `${now.toLocaleDateString('en-IN', { month: 'long' })}`,
    });

    // ── Render Weekly ──
    const weekLabel = `${shortDateLabel(mon)} – ${shortDateLabel(now)}`;
    document.getElementById('weekly-limit-label').textContent = `This Week  (${weekLabel})`;

    renderLimitBar({
        spent: weekSpent,
        limit: weeklyBudget,
        fillId: 'weekly-limit-fill',
        ratioId: 'weekly-limit-ratio',
        remainId: 'weekly-limit-remaining',
    });
}

function renderLimitBar({ spent, limit, fillId, ratioId, remainId }) {
    const ratioEl = document.getElementById(ratioId);
    const fillEl = document.getElementById(fillId);
    const remainEl = document.getElementById(remainId);

    if (limit <= 0) {
        ratioEl.textContent = '— / —';
        fillEl.style.width = '0%';
        fillEl.className = 'budget-fill';
        remainEl.textContent = 'No limit set — tap ⚙️ to set one';
        remainEl.className = 'limit-remaining';
        return;
    }

    const pct = Math.min((spent / limit) * 100, 100);
    const remaining = limit - spent;

    ratioEl.textContent = `${inr(spent)} / ${inr(limit)}`;
    fillEl.style.width = pct + '%';
    fillEl.className = 'budget-fill' + (pct >= 90 ? ' danger' : pct >= 70 ? ' warn' : '');

    if (remaining >= 0) {
        remainEl.textContent = `${inr(remaining)} remaining`;
        remainEl.className = 'limit-remaining' + (pct >= 90 ? ' danger' : '');
    } else {
        remainEl.textContent = `${inr(Math.abs(remaining))} over limit!`;
        remainEl.className = 'limit-remaining danger';
    }
}

// ─── EMI Tracker ───────────────────────────────────────────────────────────────

async function loadEMIList() {
    const el = document.getElementById('emi-list');
    el.innerHTML = '<p class="loading-state">Loading…</p>';

    const { data, error } = await db
        .from('emi_tracker')
        .select('*')
        .order('created_at', { ascending: true });

    if (error) {
        el.innerHTML = '<p class="empty-state">Failed to load loans.</p>';
        return;
    }
    if (!data || data.length === 0) {
        el.innerHTML = '<p class="empty-state" style="padding:24px 0">No EMIs added yet. Tap ➕ to add one.</p>';
        return;
    }

    el.innerHTML = data.map(loan => renderEMICard(loan)).join('');
}

function renderEMICard(loan) {
    const totalPaid = parseFloat(loan.total_paid);
    const totalAmt = parseFloat(loan.total_amount);
    const paidPct = totalAmt > 0 ? Math.min((totalPaid / totalAmt) * 100, 100).toFixed(1) : '0.0';
    const monthsLeft = loan.remaining_tenure;
    const totalTenure = loan.total_tenure;
    const monthsPaid = totalTenure - monthsLeft;
    const isComplete = monthsLeft <= 0 || !loan.is_active;

    const tenureBar = `
        <div class="mini-track" style="margin-top:5px">
            <div class="mini-fill emi-fill" style="width:${paidPct}%"></div>
        </div>`;

    return `
    <div class="emi-card ${isComplete ? 'completed' : ''}" id="emi-card-${loan.id}">
        <div class="emi-header">
            <div class="emi-icon">${loan.loan_icon}</div>
            <div class="emi-info">
                <div class="emi-name">${loan.loan_name}</div>
                <div class="emi-per-month">${inr(loan.emi_amount)} / month</div>
            </div>
            ${isComplete
            ? '<span class="emi-badge">✅ Paid Off</span>'
            : `<button class="del-btn" onclick="deleteEMI('${loan.id}')" title="Remove loan">🗑️</button>`
        }
        </div>
        <div class="emi-progress-section">
            <div class="emi-progress-header">
                <span>Paid: ${inr(totalPaid)}</span>
                <span>Total: ${inr(totalAmt)}</span>
            </div>
            <div class="budget-track">
                <div class="budget-fill emi-fill" style="width:${paidPct}%"></div>
            </div>
            <div class="emi-tenure">
                <span>${monthsPaid} of ${totalTenure} months paid</span>
                <span>${isComplete ? 'Complete!' : `${monthsLeft} months left`}</span>
            </div>
        </div>
    </div>`;
}

// ─── Add EMI Modal ─────────────────────────────────────────────────────────────

// ─── Add EMI Modal ─────────────────────────────────────────────────────────────

function openAddEMI() {
    // Reset form
    document.getElementById('emi-name').value = '';
    document.getElementById('emi-total').value = '';
    document.getElementById('emi-monthly').value = '';
    document.getElementById('emi-tenure').value = '';
    document.getElementById('emi-paid-months').value = '0';
    // default icon via select dropdown
    document.getElementById('emi-icon-select').value = '🏠';
    selectedEMIIcon = '🏠';
    document.getElementById('emi-modal').style.display = 'flex';
}

function closeAddEMI() {
    document.getElementById('emi-modal').style.display = 'none';
    closeKeyboard(); // dismiss on close
}

function closeKeyboard() {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
}

function pickEMIIcon(btn) {
    // Keep backward compatibility; update select as well
    selectedEMIIcon = btn.dataset.icon;
    document.getElementById('emi-icon-select').value = selectedEMIIcon;
    document.querySelectorAll('.icon-opt').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
}

async function saveEMI() {
    // ---- INPUT VALUES -------------------------------------------------
    const name = document.getElementById('emi-name').value.trim();
    const totalAmt = parseFloat(document.getElementById('emi-total').value);
    const emiAmt = parseFloat(document.getElementById('emi-monthly').value);
    const tenure = parseInt(document.getElementById('emi-tenure').value, 10);
    const paidMonths = parseInt(document.getElementById('emi-paid-months').value, 10) || 0;
    const icon = document.getElementById('emi-icon-select').value; // selected loan icon

    // ---- VALIDATION ---------------------------------------------------
    if (!name) { toast('⚠️ Enter a loan name'); return; }
    if (!totalAmt || totalAmt <= 0) { toast('⚠️ Enter total loan amount'); return; }
    if (!emiAmt || emiAmt <= 0) { toast('⚠️ Enter monthly EMI amount'); return; }
    if (!tenure || tenure <= 0) { toast('⚠️ Enter total tenure in months'); return; }
    if (paidMonths < 0 || paidMonths >= tenure) {
        toast('⚠️ Paid months must be between 0 and tenure‑1'); return;
    }

    // ---- CALCULATIONS -------------------------------------------------
    const remaining = tenure - paidMonths;
    const totalPaid = emiAmt * paidMonths;

    // Start date = today minus paidMonths months
    const startD = new Date();
    startD.setMonth(startD.getMonth() - paidMonths);
    const startDate = startD.toISOString().split('T')[0];

    // last_deducted = first day of the current month
    const now = new Date();
    const lastDeducted = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    // ---- RECORD FOR SUPABASE -----------------------------------------
    const record = {
        owner_id: authUser.id,
        loan_name: name,
        loan_icon: icon,          // <-- use the selected icon
        total_amount: totalAmt,
        emi_amount: emiAmt,
        total_tenure: tenure,
        remaining_tenure: remaining,
        total_paid: totalPaid,
        start_date: startDate,
        last_deducted: lastDeducted,
        is_active: remaining > 0,
    };

    // ---- UI FEEDBACK --------------------------------------------------
    const saveBtn = document.querySelector('#emi-modal .modal-save');
    saveBtn.textContent = 'Saving…';
    saveBtn.disabled = true;

    const { error } = await db.from('emi_tracker').insert([record]);

    saveBtn.textContent = 'Save';
    saveBtn.disabled = false;

    if (error) { console.error(error); toast('❌ Failed to save EMI'); return; }

    closeAddEMI();
    toast('✅ Loan added!');
    loadEMIList();
}

async function deleteEMI(id) {
    if (!confirm('Remove this loan from tracker?')) return;

    const { error } = await db.from('emi_tracker').delete().eq('id', id);
    if (error) { toast('❌ Delete failed'); return; }

    document.getElementById(`emi-card-${id}`)?.remove();
    const list = document.getElementById('emi-list');
    if (list && !list.querySelector('.emi-card')) {
        list.innerHTML = '<p class="empty-state" style="padding:24px 0">No EMIs added yet. Tap ➕ to add one.</p>';
    }
    toast('🗑️ Removed');
}

// ─── EMI Auto-Deduction (on app open) ─────────────────────────────────────────
// On every app open, check if 1st of the current month has passed since
// last_deducted. If so, reduce remaining_tenure and increase total_paid.

async function runEMIAutoDeduct() {
    const now = new Date();
    const thisFirst = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisFirstStr = thisFirst.toISOString().split('T')[0];

    const { data: loans, error } = await db
        .from('emi_tracker')
        .select('*')
        .eq('is_active', true);

    if (error || !loans || loans.length === 0) return;

    for (const loan of loans) {
        // Calculate how many 1st-of-months have passed since last_deducted
        const lastDeductedDate = loan.last_deducted
            ? new Date(loan.last_deducted + 'T00:00:00')
            : new Date(loan.start_date + 'T00:00:00');

        // Count missed months: months where the 1st has already passed
        let missed = 0;
        const cursor = new Date(lastDeductedDate);
        cursor.setMonth(cursor.getMonth() + 1); // move to next 1st
        cursor.setDate(1);

        while (cursor <= thisFirst) {
            missed++;
            cursor.setMonth(cursor.getMonth() + 1);
        }

        if (missed === 0) continue;

        // Cap so we don't go below 0 tenure
        const actualMissed = Math.min(missed, loan.remaining_tenure);
        const newRemaining = loan.remaining_tenure - actualMissed;
        const newPaid = parseFloat(loan.total_paid) + parseFloat(loan.emi_amount) * actualMissed;
        const nowActive = newRemaining > 0;

        await db.from('emi_tracker').update({
            remaining_tenure: newRemaining,
            total_paid: newPaid,
            last_deducted: thisFirstStr,
            is_active: nowActive,
        }).eq('id', loan.id);
    }
}
