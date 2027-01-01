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
let monthlyBudget = 100000;     // current calendar-month budget
let weeklyBudget = 0;          // stored weekly budget amount
let alertPercent = 90;
let budgetMonthKey = '';
let summaryExpenses = [];
let analysisFilter = 'all';
let ccStatementDay = 15;
let ccPaymentDay = 4;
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

async function startApp(user) {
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
    await loadBudget();
    await loadCCSettings();

    // Run EMI auto-deduction on startup
    runEMIAutoDeduct();
}

async function loadCCSettings() {
    const { data } = await db.from('cc_settings').select('statement_day, payment_day').eq('id', 1).maybeSingle();
    if (data) { ccStatementDay = Number(data.statement_day) || 15; ccPaymentDay = Number(data.payment_day) || 4; }
}

function openCCSettings() {
    document.getElementById('cc-statement-day').value = ccStatementDay;
    document.getElementById('cc-payment-day').value = ccPaymentDay;
    document.getElementById('cc-settings-modal').style.display = 'flex';
}

async function saveCCSettings() {
    const statement = Number(document.getElementById('cc-statement-day').value);
    const payment = Number(document.getElementById('cc-payment-day').value);
    if (![statement,payment].every(n=>Number.isInteger(n)&&n>=1&&n<=28)) { toast('Enter days from 1 to 28'); return; }
    const { error } = await db.from('cc_settings').upsert({ id:1, statement_day:statement, payment_day:payment });
    if (error) { toast('❌ Save failed. Run the CC settings SQL migration first.'); return; }
    ccStatementDay=statement; ccPaymentDay=payment;
    document.getElementById('cc-settings-modal').style.display='none';
    toast('Credit card dates saved');
    loadSummary();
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
    return loadBudgetForMonth(todayStr().slice(0, 7));
}

async function loadBudgetForMonth(key) {
    budgetMonthKey = key;
    const { data, error } = await db.from('monthly_budgets').select('monthly_budget, weekly_budget, alert_percent').eq('month_key', key).maybeSingle();
    if (error) { console.error('Budget load failed', error); return; }
    if (data) { monthlyBudget = Number(data.monthly_budget) || 100000; weeklyBudget = Number(data.weekly_budget) || 0; alertPercent = Number(data.alert_percent) || 90; return; }
    const { data: legacy } = await db.from('budget_settings').select('monthly_budget, weekly_budget').eq('id', 1).maybeSingle();
    monthlyBudget = Number(legacy?.monthly_budget) || 100000;
    weeklyBudget = Number(legacy?.weekly_budget) || 0;
    alertPercent = 90;
}

function openBudgetSettings() {
    document.getElementById('budget-input').value = monthlyBudget > 0 ? monthlyBudget : '';
    document.getElementById('weekly-budget-input').value = weeklyBudget > 0 ? weeklyBudget : '';
    document.getElementById('alert-percent-input').value = alertPercent;
    document.getElementById('budget-month-label').textContent = monthLabel(new Date(`${budgetMonthKey || todayStr().slice(0,7)}-01T00:00:00`));
    document.getElementById('budget-modal').style.display = 'flex';
}

function closeBudgetSettings() {
    document.getElementById('budget-modal').style.display = 'none';
}

async function saveBudget() {
    const monthly = parseFloat(document.getElementById('budget-input').value);
    const weekly = parseFloat(document.getElementById('weekly-budget-input').value);
    const alert = Number(document.getElementById('alert-percent-input').value);

    if (!monthly || monthly <= 0) { toast('⚠️ Enter a valid monthly limit'); return; }
    if (weekly < 0 || !Number.isFinite(weekly)) { toast('⚠️ Enter a valid weekly limit'); return; }
    if (alert < 1 || alert > 100) { toast('⚠️ Alert percent must be 1–100'); return; }

    const { error } = await db.from('monthly_budgets').upsert({
        month_key: budgetMonthKey || todayStr().slice(0, 7),
        monthly_budget: monthly,
        weekly_budget: weekly,
        alert_percent: alert,
        updated_at: new Date().toISOString(),
    });

    if (error) { toast('❌ Failed to save limits'); return; }

    monthlyBudget = monthly;
    weeklyBudget = weekly;
    alertPercent = alert;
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
        const isExceptional = t.expense_class === 'exceptional';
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
            ${t.type === 'expense' ? `<button class="expense-tag ${isExceptional ? 'exceptional' : 'regular'}" aria-label="${isExceptional ? 'Exceptional' : 'Regular'} expense; tap to change" title="${isExceptional ? 'Exceptional' : 'Regular'} — tap to change" onclick="toggleExpenseClass('${t.id}','${isExceptional ? 'regular' : 'exceptional'}')">${isExceptional ? 'E' : 'R'}</button>` : ''}
        </div>`;
    }).join('');
}

async function toggleExpenseClass(id, next) {
    const { error } = await db.from('transactions').update({ expense_class: next }).eq('id', id);
    if (error) { toast('❌ Could not update classification'); return; }
    toast(`Marked ${next}`);
    loadHistory();
    if (document.getElementById('summary-view').classList.contains('active')) loadSummary();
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
    await loadBudgetForMonth(`${y}-${m}`);

    const { data, error } = await db
        .from('transactions')
        .select('*')
        .gte('date', from)
        .lte('date', to);

    if (error) return;

    const expenses = (data || []).filter(t => t.type === 'expense');
    summaryExpenses = expenses;
    const regular = expenses.filter(t => (t.expense_class || 'regular') === 'regular');
    const exceptional = expenses.filter(t => t.expense_class === 'exceptional');

    const totalExp = expenses.reduce((s, t) => s + parseFloat(t.amount), 0);
    document.getElementById('total-spent').textContent = inr(totalExp);

    renderBudgetBar(regular.reduce((s,t) => s + Number(t.amount), 0));
    document.getElementById('exceptional-total').textContent = inr(exceptional.reduce((s,t) => s + Number(t.amount), 0));
    document.getElementById('regular-total').textContent = inr(regular.reduce((s,t) => s + Number(t.amount), 0));
    renderSpendingAnalysis(expenses, last, y, summaryMonth.getMonth());
    await renderMonthComparison(y, summaryMonth.getMonth());
    renderCategoryBreakdown(expenses, totalExp);
    renderPaymentBreakdown(expenses, y, summaryMonth.getMonth());
    renderDashboard(expenses);
}

async function renderDashboard(expenses) {
    const el = document.getElementById('dashboard-cards');
    const currentMonth = todayStr().slice(0,7);
    const now = new Date();
    const weekNo = Math.floor((now.getDate()-1)/7);
    const weekStart = `${currentMonth}-${String(weekNo*7+1).padStart(2,'0')}`;
    const weekEnd = `${currentMonth}-${String(Math.min(new Date(now.getFullYear(),now.getMonth()+1,0).getDate(),weekNo*7+7)).padStart(2,'0')}`;
    const [{data: monthRows=[]}, {data: budgetRow}, {data: weekRows=[]}, {data: loans=[]}, {data: ccRows=[]}] = await Promise.all([
        db.from('transactions').select('amount,expense_class').eq('type','expense').gte('date',`${currentMonth}-01`).lte('date',todayStr()),
        db.from('monthly_budgets').select('monthly_budget,weekly_budget').eq('month_key',currentMonth).maybeSingle(),
        db.from('transactions').select('amount,expense_class').eq('type','expense').gte('date',weekStart).lte('date',weekEnd),
        db.from('emi_tracker').select('emi_amount,remaining_tenure,is_active'),
        db.from('transactions').select('amount,date').eq('type','expense').in('payment_mode',['CC','Credit Card']).gte('date',getCCCycleForDate(todayStr()).startStr).lte('date',getCCCycleForDate(todayStr()).endStr),
    ]);
    const regular = monthRows.filter(t => (t.expense_class || 'regular') === 'regular').reduce((s,t)=>s+Number(t.amount),0);
    const exceptional = monthRows.filter(t => t.expense_class === 'exceptional').reduce((s,t)=>s+Number(t.amount),0);
    const currentMonthlyLimit = Number(budgetRow?.monthly_budget) || 100000;
    const currentWeeklyLimit = Number(budgetRow?.weekly_budget) || 0;
    const weekSpent = weekRows.filter(t=>(t.expense_class || 'regular')==='regular').reduce((s,t)=>s+Number(t.amount),0);
    const emi = loans.filter(l=>l.is_active && Number(l.remaining_tenure)>0).reduce((s,l)=>s+Number(l.emi_amount),0);
    const unbilled = ccRows.reduce((s,t)=>s+Number(t.amount),0);
    const cycle = getCCCycleForDate(todayStr());
    const remaining = Math.max(0,currentMonthlyLimit-regular);
    el.innerHTML = [
      ['Monthly budget left',inr(remaining)], ['Regular expenses',inr(regular)], ['Exceptional expenses',inr(exceptional)],
      ['Monthly utilisation',`${currentMonthlyLimit ? Math.round(regular/currentMonthlyLimit*100) : 0}%`],
      ['Current week',`${inr(weekSpent)}${currentWeeklyLimit ? ` / ${inr(currentWeeklyLimit)}` : ''}`],
      ['Weekly budget left',currentWeeklyLimit ? inr(Math.max(0,currentWeeklyLimit-weekSpent)) : 'No weekly limit'],
      ['CC unbilled',inr(unbilled)], ['CC payment due',fmtDate(ccDueDate(cycle.key))], ['Monthly EMI commitments',inr(emi)],
    ].map(([label,value])=>`<div class="dashboard-card"><span>${label}</span><b>${value}</b></div>`).join('');
}

function setAnalysisFilter(filter, button) {
    analysisFilter = filter;
    document.querySelectorAll('[data-analysis-filter]').forEach(b=>b.classList.toggle('active', b===button));
    const filtered = summaryExpenses.filter(t => filter === 'all' || (filter === 'fixed' ? ['emi','bills'].includes(t.category) : (t.expense_class || 'regular') === filter));
    const days = new Date(summaryMonth.getFullYear(), summaryMonth.getMonth()+1, 0).getDate();
    renderSpendingAnalysis(filtered, days, summaryMonth.getFullYear(), summaryMonth.getMonth());
}

async function renderMonthComparison(year, month) {
    const el = document.getElementById('month-comparison');
    const prev = new Date(year, month-1, 1);
    const from = localDateStr(prev), to = localDateStr(new Date(year,month,0));
    const { data = [] } = await db.from('transactions').select('amount,type').eq('type','expense').gte('date',from).lte('date',to);
    const prevTotal = data.reduce((s,t)=>s+Number(t.amount),0);
    const currentTotal = summaryExpenses.reduce((s,t)=>s+Number(t.amount),0);
    const delta = currentTotal-prevTotal;
    el.innerHTML = `<div class="analysis-grid"><div class="analysis-card"><span>${monthLabel(prev)}</span><b>${inr(prevTotal)}</b></div><div class="analysis-card"><span>${monthLabel(new Date(year,month,1))}</span><b>${inr(currentTotal)}</b></div></div><div class="analysis-row"><span>Change vs previous month</span><b>${delta >= 0 ? '+' : '−'}${inr(Math.abs(delta))}${prevTotal ? ` (${Math.round(delta/prevTotal*100)}%)` : ''}</b></div>`;
}

function renderSpendingAnalysis(expenses, days, year, month) {
    const totals = Array(days).fill(0);
    expenses.forEach(t => { const d = Number(t.date.slice(-2)); totals[d - 1] += Number(t.amount); });
    const sum = totals.reduce((a,b) => a+b, 0);
    const active = totals.filter(v => v > 0);
    const top = totals.map((amount, i) => ({ amount, day: i + 1 })).sort((a,b) => b.amount-a.amount)[0];
    const week = Array(5).fill(0);
    totals.forEach((v, i) => { week[Math.floor(i / 7)] += v; });
    const regularWeek = Array(5).fill(0);
    expenses.forEach(t => { if ((t.expense_class || 'regular') === 'regular') regularWeek[Math.floor((Number(t.date.slice(-2)) - 1) / 7)] += Number(t.amount); });
    const weekdays = Array(7).fill(0), counts = Array(7).fill(0);
    totals.forEach((v, i) => { const wd = new Date(year, month, i + 1).getDay(); weekdays[wd] += v; counts[wd]++; });
    const mean = (vals) => vals.length ? vals.reduce((a,b)=>a+b,0)/vals.length : 0;
    const weekdayMean = mean(totals.filter((_,i)=>![0,6].includes(new Date(year,month,i+1).getDay())));
    const weekendMean = mean(totals.filter((_,i)=>[0,6].includes(new Date(year,month,i+1).getDay())));
    const labels = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    document.getElementById('analysis-content').innerHTML = `
      <div class="analysis-grid">
        <div class="analysis-card"><span>Average per calendar day</span><b>${inr(sum / Math.max(1, days))}</b></div>
        <div class="analysis-card"><span>Zero-spend days</span><b>${totals.filter(v=>!v).length}</b></div>
        <div class="analysis-card"><span>Highest spend date</span><b>${top?.amount ? `${top.day} ${monthLabel(new Date(year,month,1)).split(' ')[0]} · ${inr(top.amount)}` : '—'}</b></div>
        <div class="analysis-card"><span>Weekday / weekend daily avg</span><b>${inr(weekdayMean)} / ${inr(weekendMean)}</b></div>
      </div>
      <p class="section-label">Calendar spending</p>
      <div class="heatmap">${totals.map((v,i)=>`<button title="${i+1}: ${inr(v)}" onclick="showDayTransactions('${year}-${String(month+1).padStart(2,'0')}-${String(i+1).padStart(2,'0')}')" class="heat-cell ${v ? 'spent' : ''}" style="--heat:${Math.min(1,v/(Math.max(...totals,1)))}">${i+1}</button>`).join('')}</div>
      <p class="section-label">Weekly expenditure</p>
      ${week.map((v,i)=>{ const regular=regularWeek[i], pct=weeklyBudget ? Math.round(regular/weeklyBudget*100) : 0; return `<div class="weekly-analysis"><div class="analysis-row"><span>Week ${i+1} · days ${i*7+1}–${Math.min(days,i*7+7)}</span><b>${inr(v)}</b></div>${weeklyBudget ? `<div class="budget-track"><div class="budget-fill ${pct>=100?'danger':pct>=alertPercent?'warn':''}" style="width:${Math.min(100,pct)}%"></div></div><div class="analysis-row"><span>Regular budget: ${pct}% used</span><b>${inr(Math.max(0,weeklyBudget-regular))} left${regular>weeklyBudget?` · ${inr(regular-weeklyBudget)} over`:''}</b></div>` : '<div class="analysis-row"><span>Set a weekly limit to see utilisation.</span></div>'}</div>`}).join('')}
      <div class="analysis-card"><span>Highest regular-spend week</span><b>Week ${regularWeek.indexOf(Math.max(...regularWeek))+1} · ${inr(Math.max(...regularWeek))}</b></div>
      <p class="section-label">Week-to-week comparison</p>
      ${week.map((v,i)=>`<div class="analysis-row"><span>Week ${i+1}</span><b>${inr(v)}${i?` · ${v-week[i-1]>=0?'+':''}${inr(v-week[i-1])} vs prior`:''}</b></div>`).join('')}
      <p class="section-label">Average by day of week</p>
      <div class="analysis-row">${labels.map((name,i)=>`${name}: ${inr(weekdays[i]/Math.max(1,counts[i]))}`).join(' · ')}</div>
      <div id="selected-day-transactions"></div>`;
}

async function showDayTransactions(day) {
    const { data = [], error } = await db.from('transactions').select('*').eq('type','expense').eq('date',day).order('created_at');
    const el = document.getElementById('selected-day-transactions');
    if (!el) return;
    el.innerHTML = error ? '<p>Could not load that date.</p>' : `<p class="section-label">${fmtDate(day)} · ${inr(data.reduce((s,t)=>s+Number(t.amount),0))}</p>${data.map(t=>`<div class="analysis-row"><span>${t.notes || EXPENSE_CATS.find(c=>c.id===t.category)?.name || t.category}</span><b>${inr(t.amount)}</b></div>`).join('') || '<p class="empty-state">No expenses on this date.</p>'}`;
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
    alert.style.display = pct >= alertPercent ? 'block' : 'none';
    alert.textContent = `⚠️ You've used ${alertPercent}%+ of your regular monthly budget.`;
    const today = new Date();
    const isThisMonth = summaryMonth.getFullYear() === today.getFullYear() && summaryMonth.getMonth() === today.getMonth();
    const elapsed = isThisMonth ? today.getDate() : (summaryMonth < today ? new Date(summaryMonth.getFullYear(), summaryMonth.getMonth()+1, 0).getDate() : 0);
    const remainingDays = Math.max(1, new Date(summaryMonth.getFullYear(), summaryMonth.getMonth()+1, 0).getDate() - elapsed);
    document.getElementById('daily-allowance').textContent = `Remaining: ${inr(Math.max(0, monthlyBudget-totalExp))} · daily allowance ${inr(Math.max(0,monthlyBudget-totalExp)/remainingDays)}`;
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
    const end = new Date(endYear, endMonthIdx, Math.min(ccStatementDay, new Date(endYear,endMonthIdx+1,0).getDate()));
    const start = new Date(endYear, endMonthIdx - 1, Math.min(ccStatementDay, new Date(endYear,endMonthIdx,0).getDate()) + 1);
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
    return d > ccStatementDay ? getCCCycle(y, m) : getCCCycle(y, m - 1);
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

    const icons = { 'UPI': '📱' };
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
        const inProgressCycle = getCCCycle(todayY, todayD > ccStatementDay ? todayM + 1 : todayM);

        const [txRes, clearedRes] = await Promise.all([
            db.from('transactions')
                .select('amount, date')
                .eq('type', 'expense')
                .in('payment_mode', ['Credit Card', 'CC'])
                .lte('date', inProgressCycle.endStr),
            db.from('cc_bills')
                .select('cycle_key, is_cleared, is_paid, statement_amount, due_date')
                .eq('is_cleared', true),
        ]);

        if (clearedRes.error) {
            console.warn('cc_bills lookup failed:', clearedRes.error.message);
        }

        const clearedRows = new Map((clearedRes.data || []).map(r => [r.cycle_key, r]));
        const clearedKeys = new Set(clearedRows.keys());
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

        (clearedRes.data || []).forEach(bill => {
            if (!bill.due_date) return;
            ccRows.push(`<div class="cc-bill-row"><span class="cc-bill-label">Statement ${bill.is_paid ? 'paid' : 'unpaid'} · due ${fmtDate(bill.due_date)}</span><span class="cc-bill-amount">${inr(bill.statement_amount || 0)}</span>${bill.is_paid ? '' : `<button class="cc-clear-btn" onclick="markCCBillPaid('${bill.cycle_key}')">Mark paid</button>`}</div>`);
        });

        const inProgressTotal = cycleMap[inProgressCycle.key]?.total || 0;
        if (inProgressTotal > 0) {
            ccRows.push(`
            <div class="cc-bill-row next">
                <span class="cc-bill-label">Unbilled ${inProgressCycle.label} · due ${fmtDate(ccDueDate(inProgressCycle.key))}</span>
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
    const actual = prompt(`Enter reconciled statement amount for ${label}:`);
    if (actual === null || !Number.isFinite(Number(actual)) || Number(actual) < 0) return;

    btn.disabled = true;
    btn.textContent = 'Clearing…';

    const { error } = await db.from('cc_bills').upsert({
        owner_id: authUser.id,
        cycle_key: cycleKey,
        cycle_start: startStr,
        cycle_end: endStr,
        is_cleared: true,
        is_paid: false,
        statement_amount: Number(actual),
        due_date: ccDueDate(cycleKey),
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

function ccDueDate(cycleKey) {
    const [year, month] = cycleKey.split('-').map(Number);
    const d = new Date(year, month - 1, Math.min(ccPaymentDay, new Date(year,month,0).getDate()));
    d.setMonth(d.getMonth() + 1);
    return localDateStr(d);
}

async function markCCBillPaid(cycleKey) {
    const { error } = await db.from('cc_bills').update({ is_paid: true, cleared_at: new Date().toISOString() }).eq('cycle_key', cycleKey);
    if (error) { toast('❌ Could not mark bill paid'); return; }
    toast('✅ Bill marked paid');
    loadSummary();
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
        .select('amount, expense_class')
        .eq('type', 'expense')
        .gte('date', `${y}-${m}-01`)
        .lte('date', todayStr());

    const monthSpent = (monthData || []).filter(t => (t.expense_class || 'regular') === 'regular').reduce((s, t) => s + parseFloat(t.amount), 0);

    // ── Weekly spend (Mon → today) ──
    const day = now.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const mon = new Date(now);
    mon.setDate(now.getDate() + diff);
    const weekNo = Math.floor((now.getDate() - 1) / 7);
    const weekStart = new Date(now.getFullYear(), now.getMonth(), weekNo * 7 + 1);
    const weekEnd = new Date(now.getFullYear(), now.getMonth(), Math.min(weekNo * 7 + 7, last));
    const monStr = localDateStr(weekStart);

    const { data: weekData } = await db
        .from('transactions')
        .select('amount, expense_class')
        .eq('type', 'expense')
        .gte('date', monStr)
        .lte('date', todayStr());

    const weekSpent = (weekData || []).filter(t => (t.expense_class || 'regular') === 'regular').reduce((s, t) => s + parseFloat(t.amount), 0);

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
    const weekLabel = `${shortDateLabel(weekStart)} – ${shortDateLabel(weekEnd)}`;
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

    const active = data.filter(loan => loan.is_active && Number(loan.remaining_tenure) > 0);
    el.innerHTML = `<div class="analysis-card"><span>Total monthly EMI commitments</span><b>${inr(active.reduce((s,l)=>s+Number(l.emi_amount),0))}</b></div>` + data.map(loan => renderEMICard(loan)).join('');
}

function renderEMICard(loan) {
    const totalPaid = parseFloat(loan.total_paid);
    const totalAmt = parseFloat(loan.total_amount);
    const paidPct = totalAmt > 0 ? Math.min((totalPaid / totalAmt) * 100, 100).toFixed(1) : '0.0';
    const monthsLeft = loan.remaining_tenure;
    const totalTenure = loan.total_tenure;
    const monthsPaid = totalTenure - monthsLeft;
    const isComplete = monthsLeft <= 0 || !loan.is_active;
    const finish = new Date();
    finish.setMonth(finish.getMonth() + Number(monthsLeft || 0));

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
                <div class="emi-per-month">${inr(loan.emi_amount)} / month · ${monthsLeft} months left</div>
            </div>
            ${isComplete
            ? '<span class="emi-badge">✅ Paid Off</span>'
            : `<button class="class-btn" onclick="editLoan('${loan.id}',${Number(loan.emi_amount)},${Number(loan.remaining_tenure)})">Edit</button><button class="class-btn" onclick="closeLoan('${loan.id}')">Close</button>`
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
                <span>${isComplete ? 'Complete!' : `Est. finish ${monthLabel(finish)}`}</span>
            </div>
        </div>
    </div>`;
}

async function editLoan(id, oldEmi, oldMonths) {
    const name = prompt('Loan name'); if (name === null || !name.trim()) return;
    const emi = Number(prompt('Monthly EMI amount', oldEmi)); if (!Number.isFinite(emi) || emi <= 0) return;
    const months = Number(prompt('Remaining tenure in months', oldMonths)); if (!Number.isInteger(months) || months < 0) return;
    const { error } = await db.from('emi_tracker').update({ loan_name:name.trim(), emi_amount:emi, remaining_tenure:months, is_active:months>0 }).eq('id',id);
    if (error) { toast('❌ Could not update loan'); return; }
    toast('Loan updated'); loadEMIList();
}

async function closeLoan(id) {
    if (!confirm('Mark this loan as closed?')) return;
    const { error } = await db.from('emi_tracker').update({ is_active:false, remaining_tenure:0 }).eq('id',id);
    if (error) { toast('❌ Could not close loan'); return; }
    toast('Loan closed'); loadEMIList();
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
        const nowActive = newRemaining > 0;

        await db.from('emi_tracker').update({
            remaining_tenure: newRemaining,
            last_deducted: thisFirstStr,
            is_active: nowActive,
        }).eq('id', loan.id);
    }
}
