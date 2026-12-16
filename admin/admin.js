/* MJ × Senioro Admin — static browser app.
 * Uses only the public Supabase anon/publishable key plus the signed-in user's JWT.
 * Never add a service_role key to this file.
 */
(() => {
  'use strict';

  const CFG = window.ADMIN_CONFIG || {};
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = {
    sb: null,
    session: null,
    user: null,
    brand: 'mj',
    section: 'overview',
    mfaFactorId: null,
    mfaChallengeId: null,
    mfaEnrollSecret: null,
    mfaIsEnrollment: false,
    cache: {},
    selectedEventId: null,
    selectedMediaIds: new Set(),
  };

  const SECTION_META = {
    overview: ['Overview', 'WORKSPACE / OVERVIEW'],
    events: ['Events', 'MJ EVENTS / EVENTS'],
    media: ['Media Library', 'MJ EVENTS / MEDIA LIBRARY'],
    'categories-mj': ['Ticket categories', 'MJ EVENTS / TICKET CATEGORIES'],
    bookings: ['Bookings', 'MJ EVENTS / BOOKINGS'],
    payments: ['Payments', 'MJ EVENTS / PAYMENTS'],
    tickets: ['Tickets & check-in', 'MJ EVENTS / TICKETS'],
    'payment-methods': ['Payment methods', 'MJ EVENTS / PAYMENT METHODS'],
    products: ['Products', 'SENIORO / PRODUCTS'],
    'categories-sr': ['Product categories', 'SENIORO / CATEGORIES'],
    orders: ['Orders', 'SENIORO / ORDERS'],
    inventory: ['Inventory', 'SENIORO / INVENTORY'],
    reviews: ['Reviews', 'SENIORO / REVIEWS'],
    shipping: ['Shipping', 'SENIORO / SHIPPING'],
    activity: ['Activity log', 'SHARED / ACTIVITY LOG'],
    settings: ['Settings', 'SHARED / SETTINGS'],
  };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function toast(message, type = 'success') {
    const item = document.createElement('div');
    item.className = `toast ${type}`;
    item.textContent = message;
    $('#toast-region').append(item);
    window.setTimeout(() => item.remove(), 4200);
  }

  function authError(message) {
    const box = $('#auth-error');
    box.textContent = message;
    box.classList.remove('hidden');
  }

  function clearAuthError() {
    $('#auth-error').classList.add('hidden');
    $('#auth-error').textContent = '';
  }

  function setBusy(button, busy, label = 'Working…') {
    if (!button) return;
    if (busy) {
      button.dataset.originalText = button.textContent;
      button.disabled = true;
      button.textContent = label;
    } else {
      button.disabled = false;
      if (button.dataset.originalText) button.textContent = button.dataset.originalText;
    }
  }

  function money(value) {
    const n = Number(value || 0);
    return new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 2 }).format(n);
  }

  function dateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function localDateValue(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const offset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - offset).toISOString().slice(0, 16);
  }

  function slugify(value) {
    return String(value || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function statusPill(value) {
    const raw = String(value || 'unknown');
    const positive = ['published', 'confirmed', 'approved', 'valid', 'delivered', 'checked_in', 'active'];
    const warning = ['draft', 'pending_payment', 'payment_submitted', 'pending_review', 'pending', 'reserved', 'new'];
    const negative = ['cancelled', 'rejected', 'expired', 'void', 'released', 'out_of_stock'];
    const cls = positive.includes(raw) ? 'green' : warning.includes(raw) ? 'amber' : negative.includes(raw) ? 'red' : 'blue';
    return `<span class="pill ${cls}">${escapeHtml(raw.replaceAll('_', ' '))}</span>`;
  }

  function showAuthLogin() {
    $('#login-form').classList.remove('hidden');
    $('#mfa-form').classList.add('hidden');
    $('#mfa-setup').classList.add('hidden');
    $('#auth-title').textContent = 'Welcome back.';
    $('#auth-subtitle').textContent = 'Sign in to manage MJ Events and Senioro.';
    $('#mfa-code').value = '';
  }

  function showMfaForm({ setup = false } = {}) {
    $('#login-form').classList.add('hidden');
    $('#mfa-form').classList.remove('hidden');
    $('#mfa-setup').classList.toggle('hidden', !setup);
    $('#auth-title').textContent = setup ? 'Set up your authenticator.' : 'One more step.';
    $('#auth-subtitle').textContent = setup
      ? 'Your admin account needs a verified authenticator before access is granted.'
      : 'Enter the current six-digit code from your authenticator app.';
    $('#mfa-code').focus();
  }

 
async function beginMfa() {
  const { data: assurance, error: assuranceError } =
    await state.sb.auth.mfa.getAuthenticatorAssuranceLevel();

  if (assuranceError) throw assuranceError;

  if (assurance?.currentLevel === 'aal2') {
    return finishAdminLogin();
  }

  const { data: factors, error: factorsError } =
    await state.sb.auth.mfa.listFactors();

  if (factorsError) throw factorsError;
console.log(
  'MFA factors:',
  (factors?.totp || []).map(f => ({
    status: f.status,
    friendlyName: f.friendly_name
  }))
);
 
const totpFactors = factors?.totp || [];
const allFactors = factors?.all || [];

const verifiedTotp = totpFactors.find(
  factor => factor.status === 'verified'
);

const unverifiedTotp = allFactors.find(
  factor =>
    factor.factor_type === 'totp' &&
    factor.status === 'unverified'
);



if (verifiedTotp) {
  state.mfaFactorId = verifiedTotp.id;
  state.mfaIsEnrollment = false;

  const { data: challenge, error: challengeError } =
    await state.sb.auth.mfa.challenge({
      factorId: verifiedTotp.id
    });

  if (challengeError) throw challengeError;

  state.mfaChallengeId = challenge.id;
  showMfaForm({ setup: false });
  return;
}

if (unverifiedTotp) {
  const { error: unenrollError } =
    await state.sb.auth.mfa.unenroll({
      factorId: unverifiedTotp.id
    });

  if (unenrollError) throw unenrollError;
}


  const { data: enrolled, error: enrollError } =
    await state.sb.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'MJ x Senioro Admin'
    });

  if (enrollError) throw enrollError;

  state.mfaFactorId = enrolled.id;
  state.mfaIsEnrollment = true;
  state.mfaEnrollSecret = enrolled.totp?.secret || '';

  const qr = enrolled.totp?.qr_code || '';

  if (qr.startsWith('<svg')) {
    $('#mfa-qr').src =
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`;
  } else {
    $('#mfa-qr').removeAttribute('src');
    $('#mfa-qr').alt =
      'QR code unavailable. Use the manual setup key below.';
  }

  $('#mfa-secret').value = state.mfaEnrollSecret;

  showMfaForm({ setup: true });
}


  async function finishAdminLogin() {
    const { data: sessionData } = await state.sb.auth.getSession();
    state.session = sessionData.session;
    if (!state.session) throw new Error('Your sign-in session is missing. Please sign in again.');
    const { data: userData, error: userError } = await state.sb.auth.getUser();
    if (userError || !userData.user) throw new Error('Could not verify your signed-in user. Please sign in again.');
    state.user = userData.user;

    const { data: allowlisted, error: allowlistError } = await state.sb
      .from('admin_users')
      .select('user_id')
      .eq('user_id', state.user.id)
      .maybeSingle();

    if (allowlistError || !allowlisted) {
      await state.sb.auth.signOut();
      state.session = null;
      state.user = null;
      throw new Error('This account is not on the admin allowlist. Ask the project owner to authorize it.');
    }

    $('#user-email').textContent = state.user.email || 'Administrator';
    $('#auth-screen').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
    await renderCurrentSection();
  }

  async function handleLogin(event) {
    event.preventDefault();
    clearAuthError();
    const button = $('#login-form button[type="submit"]');
    setBusy(button, true, 'Signing in…');
    try {
      const email = $('#login-email').value.trim();
      const password = $('#login-password').value;
      const { data, error } = await state.sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      state.session = data.session;
      await beginMfa();
    } catch (error) {
      authError(error.message || 'Sign-in failed.');
    } finally {
      setBusy(button, false);
    }
  }

  async function handleMfaVerify(event) {
    event.preventDefault();
    clearAuthError();
    const button = $('#mfa-form button[type="submit"]');
    setBusy(button, true, 'Verifying…');
    try {
      const code = $('#mfa-code').value.trim();
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit authenticator code.');
     const { error } = await state.sb.auth.mfa.challengeAndVerify({
  factorId: state.mfaFactorId,
  code
});
      if (error) throw error;
      const { data: assurance, error: assuranceError } = await state.sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assuranceError) throw assuranceError;
      if (assurance?.currentLevel !== 'aal2') throw new Error('MFA verification did not reach aal2. Try again.');
      await finishAdminLogin();
    } catch (error) {
      authError(error.message || 'MFA verification failed.');
    } finally {
      setBusy(button, false);
    }
  }

  async function restoreSession() {
    const { data, error } = await state.sb.auth.getSession();
    if (error) throw error;
    if (!data.session) return;
    state.session = data.session;
    const { data: assurance, error: assuranceError } = await state.sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError) throw assuranceError;
    if (assurance?.currentLevel === 'aal2') {
      await finishAdminLogin();
    } else {
      await beginMfa();
    }
  }

  async function signOut() {
    await state.sb.auth.signOut();
    state.session = null;
    state.user = null;
    state.cache = {};
    $('#app-shell').classList.add('hidden');
    $('#auth-screen').classList.remove('hidden');
    showAuthLogin();
  }

  function setBrand(brand) {
    state.brand = brand;
    $$('.brand-option').forEach(button => button.classList.toggle('active', button.dataset.brand === brand));
    $$('[data-brand-only]').forEach(element => {
      element.classList.toggle('hidden', element.dataset.brandOnly !== brand);
    });
    if ((brand === 'mj' && ['products','categories-sr','orders','inventory','reviews','shipping'].includes(state.section)) ||
        (brand === 'senioro' && state.section === 'media') ||
        (brand === 'senioro' && ['events','categories-mj','bookings','payments','tickets','payment-methods'].includes(state.section))) {
      navigate('overview');
    } else {
      renderCurrentSection();
    }
  }

  function navigate(section) {
    state.section = section;
    if (section !== 'media') state.selectedEventId = null;
    $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.section === section));
    renderCurrentSection();
  }

  function pageIntro(title, subtitle, action = '') {
    return `<div class="page-intro"><div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p></div>${action}</div>`;
  }

  function tablePanel(toolbar, headers, rows, empty = 'No records found.') {
    return `<div class="table-panel"><div class="table-toolbar">${toolbar}</div><div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}" class="table-empty">${escapeHtml(empty)}</td></tr>`}</tbody></table></div></div>`;
  }

  function searchToolbar(placeholder = 'Search records…', action = '') {
    return `<div class="table-toolbar-left"><input class="table-search" type="search" placeholder="${escapeHtml(placeholder)}" data-table-search>${action}</div>`;
  }

  async function count(table, query = q => q) {
    let request = state.sb.from(table).select('*', { count: 'exact', head: true });
    if (query) request = query(request);
    const { count: total, error } = await request;
    if (error) throw error;
    return total || 0;
  }

  async function renderOverview() {
    $('#page-content').innerHTML = `<div class="loading-panel"><span class="spinner"></span>Loading workspace overview…</div>`;
    try {
      const [events, upcomingBookings, pendingPayments, tickets, products, newOrders, pendingReviews, lowStock] = await Promise.all([
        count('mj_events', q => q.eq('status', 'published')),
        count('mj_bookings'),
        count('mj_payments', q => q.eq('status', 'pending_review')),
        count('mj_tickets', q => q.eq('status', 'valid')),
        count('products'),
        count('orders', q => q.eq('status', 'new')),
        count('reviews', q => q.eq('status', 'pending')),
        count('low_stock_variants'),
      ]);
      const [recentBookingsRes, activityRes] = await Promise.all([
        state.sb.from('mj_bookings').select('booking_code,customer_name,status,total_amount,created_at').order('created_at', { ascending: false }).limit(5),
        state.sb.from('mj_admin_activity').select('action,entity_type,entity_id,created_at').order('created_at', { ascending: false }).limit(5)
      ]);
      if (recentBookingsRes.error) throw recentBookingsRes.error;
      if (activityRes.error) throw activityRes.error;
      const recentRows = (recentBookingsRes.data || []).map(row => `<div class="quick-row"><span><strong>${escapeHtml(row.booking_code)}</strong> · ${escapeHtml(row.customer_name)}</span><span>${money(row.total_amount)} &nbsp; ${statusPill(row.status)}</span></div>`).join('') || '<div class="muted small">No bookings yet.</div>';
      const activityRows = (activityRes.data || []).map(row => `<div class="quick-row"><span>${escapeHtml(row.action.replaceAll('_',' '))} · ${escapeHtml(row.entity_type)}</span><span>${dateTime(row.created_at)}</span></div>`).join('') || '<div class="muted small">No admin activity recorded yet.</div>';
      $('#pending-badge').textContent = pendingPayments;
      $('#pending-badge').classList.toggle('hidden', pendingPayments === 0);
      $('#page-content').innerHTML = `
        <div class="brand-heading"><span class="brand-dot"></span><span class="eyebrow">CROSS-BRAND SNAPSHOT</span></div>
        ${pageIntro('Good to have you back.', 'A live snapshot of both business workspaces. Counts reflect the records your admin session can read.')}
        <div class="stats-grid">
          <article class="stat-card"><div class="stat-label">Published MJ events</div><div class="stat-value">${events}</div><div class="stat-foot">Public event listings</div></article>
          <article class="stat-card"><div class="stat-label">MJ bookings</div><div class="stat-value">${upcomingBookings}</div><div class="stat-foot">All booking statuses</div></article>
          <article class="stat-card"><div class="stat-label">Payments to review</div><div class="stat-value">${pendingPayments}</div><div class="stat-foot">Manual proof verification</div></article>
          <article class="stat-card"><div class="stat-label">Valid MJ tickets</div><div class="stat-value">${tickets}</div><div class="stat-foot">Not yet checked in or void</div></article>
          <article class="stat-card"><div class="stat-label">Senioro products</div><div class="stat-value">${products}</div><div class="stat-foot">Published and draft</div></article>
          <article class="stat-card"><div class="stat-label">New Senioro orders</div><div class="stat-value">${newOrders}</div><div class="stat-foot">Awaiting confirmation</div></article>
          <article class="stat-card"><div class="stat-label">Pending reviews</div><div class="stat-value">${pendingReviews}</div><div class="stat-foot">Customer reviews</div></article>
          <article class="stat-card"><div class="stat-label">Low-stock variants</div><div class="stat-value">${lowStock}</div><div class="stat-foot">Uses Senioro threshold setting</div></article>
        </div>
        <div class="split-grid">
          <section class="panel"><div class="panel-head"><h3>Recent MJ bookings</h3><button class="btn btn-ghost btn-small" data-go="bookings">View all ↗</button></div><div class="panel-body"><div class="quick-list">${recentRows}</div></div></section>
          <section class="panel"><div class="panel-head"><h3>Latest admin activity</h3><button class="btn btn-ghost btn-small" data-go="activity">View log ↗</button></div><div class="panel-body"><div class="quick-list">${activityRows}</div></div></section>
        </div>
        <div class="notice-inline" style="margin-top:15px">Payment approval and ticket check-in require an AAL2 admin session. This dashboard does not expose service-role credentials.</div>`;
    } catch (error) {
      showPageError(error, 'Could not load the overview. Check your Supabase policies and schema.');
    }
  }

  function showPageError(error, fallback) {
    console.error(error);
    $('#page-content').innerHTML = `<div class="notice-inline"><strong>Could not load this section.</strong><br>${escapeHtml(error?.message || fallback)}</div>`;
  }

  async function renderEvents() {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading events…</div>';
    const { data, error } = await state.sb.from('mj_events').select('*').order('starts_at', { ascending: true });
    if (error) return showPageError(error, 'Could not load events.');
    state.cache.events = data || [];
    const rows = state.cache.events.map(event => `<tr>
      <td><strong>${escapeHtml(event.title)}</strong><div class="muted small">${escapeHtml(event.slug)}</div></td>
      <td>${escapeHtml(event.artist_name || '—')}</td><td>${escapeHtml(event.venue_name || '—')}${event.city ? `<div class="muted small">${escapeHtml(event.city)}</div>` : ''}</td>
      <td>${escapeHtml(event.date_label || dateTime(event.starts_at))}</td><td>${statusPill(event.status)}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-small" data-edit-event="${event.id}">Edit</button><button class="btn btn-ghost btn-small" data-manage-event-media="${event.id}">Media</button><button class="btn btn-ghost btn-small" data-event-categories="${event.id}">Tickets</button></div></td>
    </tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Events', 'Create and manage the events shown on the MJ Events website.', '<button class="btn btn-primary" data-new-event>+ New event</button>')}${tablePanel(searchToolbar('Search events…'), ['Event','Artist','Venue','Start date','Status','Actions'], rows, 'No events yet. Create the first event.')}`;
  }

  function eventForm(event = {}) {
    return `
      <input type="hidden" name="id" value="${escapeHtml(event.id || '')}">
      <div class="form-grid">
        <label class="field">Event title<input name="title" required maxlength="180" value="${escapeHtml(event.title || '')}"></label>
        <label class="field">URL slug<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value="${escapeHtml(event.slug || '')}"><small>Lowercase letters, numbers and hyphens.</small></label>
        <label class="field">Artist / performer<input name="artist_name" maxlength="160" value="${escapeHtml(event.artist_name || '')}"></label>
        <label class="field">Venue<input name="venue_name" maxlength="180" value="${escapeHtml(event.venue_name || '')}"></label>
        <label class="field">City<input name="city" maxlength="100" value="${escapeHtml(event.city || '')}"></label>
        <label class="field">Event type<input name="event_type" maxlength="80" value="${escapeHtml(event.event_type || '')}" placeholder="LIVE CONCERT"></label>
        <label class="field">Display date label<input name="date_label" maxlength="80" value="${escapeHtml(event.date_label || '')}" placeholder="2026 or 14 November 2026"><small>Use a year label for older events when the exact day is not known.</small></label>
        <label class="field full">Legacy poster path<input name="poster_path" maxlength="1000" value="${escapeHtml(event.poster_path || '')}" placeholder="Optional legacy media path"><small>New cover images are uploaded and selected from the event Media Library.</small></label>
        <label class="field">Event starts<input name="starts_at" type="datetime-local" required value="${localDateValue(event.starts_at)}"></label>
        <label class="field">Doors open<input name="doors_open_at" type="datetime-local" value="${localDateValue(event.doors_open_at)}"></label>
        <label class="field">Ticket sales start<input name="sales_start_at" type="datetime-local" value="${localDateValue(event.sales_start_at)}"></label>
        <label class="field">Ticket sales end<input name="sales_end_at" type="datetime-local" value="${localDateValue(event.sales_end_at)}"></label>
        <label class="field">Status<select name="status">${['draft','published','cancelled','completed'].map(v => `<option value="${v}" ${event.status === v ? 'selected' : (!event.status && v === 'draft' ? 'selected' : '')}>${v}</option>`).join('')}</select></label>
        <label class="field full">Description<textarea name="description" maxlength="5000">${escapeHtml(event.description || '')}</textarea></label>
        <div class="field full"><small>Publishing makes the event visible to public catalogue queries. Ticket categories still need to be active and available.</small></div>
      </div>`;
  }

  function openDialog(title, eyebrow, html, onSubmit) {
    $('#dialog-title').textContent = title;
    $('#dialog-eyebrow').textContent = eyebrow;
    $('#dialog-fields').innerHTML = html;
    $('#editor-form button[type="submit"]').classList.remove('hidden');
    const dialog = $('#editor-dialog');
    dialog.showModal();
    state.dialogSubmit = onSubmit;
  }

  function closeDialog() {
    $('#editor-dialog').close();
    state.dialogSubmit = null;
  }

  async function saveEvent(form) {
    const fd = new FormData(form);
    const id = String(fd.get('id') || '');
    const title = String(fd.get('title') || '').trim();
    const slug = String(fd.get('slug') || '').trim() || slugify(title);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Slug must use lowercase letters, numbers and hyphens.');
    const startsAt = fd.get('starts_at');
    if (!startsAt) throw new Error('Event start date is required.');
    const payload = {
      title, slug,
      artist_name: String(fd.get('artist_name') || '').trim() || null,
      venue_name: String(fd.get('venue_name') || '').trim() || null,
      city: String(fd.get('city') || '').trim() || null,
      poster_path: String(fd.get('poster_path') || '').trim() || null,
      event_type: String(fd.get('event_type') || '').trim() || null,
      date_label: String(fd.get('date_label') || '').trim() || null,
      starts_at: new Date(startsAt).toISOString(),
      doors_open_at: fd.get('doors_open_at') ? new Date(fd.get('doors_open_at')).toISOString() : null,
      sales_start_at: fd.get('sales_start_at') ? new Date(fd.get('sales_start_at')).toISOString() : null,
      sales_end_at: fd.get('sales_end_at') ? new Date(fd.get('sales_end_at')).toISOString() : null,
      status: String(fd.get('status')),
      description: String(fd.get('description') || '').trim() || null,
      timezone: 'Africa/Cairo',
    };
    if (id) {
      const { error } = await state.sb.from('mj_events').update(payload).eq('id', id);
      if (error) throw error;
    } else {
      payload.created_by = state.user.id;
      const { error } = await state.sb.from('mj_events').insert(payload);
      if (error) throw error;
    }
    closeDialog(); toast('Event saved.'); await renderEvents();
  }


  function eventMediaUrl(item) {
    if (item?.external_url && /^https:\/\//i.test(item.external_url)) return item.external_url;
    if (!item?.storage_path) return '';
    return state.sb.storage.from('mj-event-media').getPublicUrl(item.storage_path).data?.publicUrl || '';
  }

  function mediaVisibilityLabel(item) {
    return item.is_published ? '<span class="pill green">Published</span>' : '<span class="pill amber">Hidden</span>';
  }

  async function renderMediaLibrary() {
    if (state.selectedEventId) return renderEventMediaManager(state.selectedEventId);
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading media library…</div>';
    const [{ data: events, error: eventError }, { data: media, error: mediaError }] = await Promise.all([
      state.sb.from('mj_events').select('id,title,slug,artist_name,starts_at,date_label,event_type,status').order('starts_at', { ascending: false }),
      state.sb.from('mj_event_media').select('id,event_id,media_type,is_published,is_cover')
    ]);
    if (eventError) return showPageError(eventError, 'Could not load events.');
    if (mediaError) return showPageError(mediaError, 'Could not load event media. Apply the Media Library database migration first.');
    state.cache.mediaLibrary = media || [];
    const cards = (events || []).map(event => {
      const assets = state.cache.mediaLibrary.filter(item => item.event_id === event.id);
      const cover = assets.find(item => item.is_cover && item.is_published) || assets.find(item => item.media_type === 'image' && item.is_published);
      const coverUrl = eventMediaUrl(cover);
      const published = assets.filter(item => item.is_published).length;
      const preview = coverUrl
        ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(event.title)}" loading="lazy">`
        : '<div class="media-empty-cover">MJ EVENTS</div>';
      return `<article class="media-event-card">
        <div class="media-event-cover">${preview}<span class="pill ${event.status === 'completed' ? 'blue' : event.status === 'published' ? 'green' : 'amber'}">${escapeHtml(event.status)}</span></div>
        <div class="media-event-copy"><div class="eyebrow">${escapeHtml(event.date_label || new Date(event.starts_at).getFullYear())} · ${escapeHtml(event.event_type || 'EVENT')}</div>
          <h3>${escapeHtml(event.title)}</h3><p>${escapeHtml(event.artist_name || event.slug)}</p>
          <div class="media-event-stats"><span>${assets.length} assets</span><span>${published} published</span></div>
          <button class="btn btn-primary btn-small" data-manage-event-media="${event.id}">Manage event ↗</button>
        </div>
      </article>`;
    }).join('');
    $('#page-content').innerHTML = `
      ${pageIntro('Media Library', 'Every event has its own gallery, cover image and visibility controls. Manage older and upcoming events from one place.', '<button class="btn btn-primary" data-new-event>+ Add event</button>')}
      <div class="media-library-grid">${cards || '<div class="empty-panel">No events yet. Create an event to start its media library.</div>'}</div>`;
  }

  async function renderEventMediaManager(eventId) {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Opening event workspace…</div>';
    const [{ data: event, error: eventError }, { data: media, error: mediaError }] = await Promise.all([
      state.sb.from('mj_events').select('*').eq('id', eventId).single(),
      state.sb.from('mj_event_media').select('*').eq('event_id', eventId).order('sort_order', { ascending: true }).order('created_at', { ascending: true })
    ]);
    if (eventError) return showPageError(eventError, 'Could not load this event.');
    if (mediaError) return showPageError(mediaError, 'Could not load this event gallery. Apply the Media Library database migration first.');
    state.cache.activeMediaEvent = event;
    state.cache.eventMedia = media || [];
    const availableMediaIds = new Set(state.cache.eventMedia.map(item => item.id));
    state.selectedMediaIds = new Set([...state.selectedMediaIds].filter(id => availableMediaIds.has(id)));
    const mediaCards = state.cache.eventMedia.map(item => {
      const url = eventMediaUrl(item);
      const selected = state.selectedMediaIds.has(item.id);
      const preview = item.media_type === 'video'
        ? `<video src="${escapeHtml(url)}" muted playsinline preload="metadata"></video>`
        : `<img src="${escapeHtml(url)}" alt="${escapeHtml(item.alt_text || event.title)}" loading="lazy">`;
      return `<article class="media-asset-card ${selected ? 'is-selected' : ''}">
        <div class="media-asset-preview">${preview}
          <label class="media-select-checkbox"><input type="checkbox" data-select-event-media="${item.id}" ${selected ? 'checked' : ''}><span>Select</span></label>
          ${item.is_cover ? '<span class="media-cover-flag">COVER IMAGE</span>' : ''}
        </div>
        <div class="media-asset-info"><div class="media-asset-top"><span class="eyebrow">${escapeHtml(item.media_type.toUpperCase())}</span>${mediaVisibilityLabel(item)}</div>
          <strong>${escapeHtml(item.caption || item.alt_text || 'Untitled media')}</strong>
          <div class="media-asset-actions">
            <button class="btn btn-ghost btn-small" data-edit-event-media="${item.id}">Edit</button>
            ${item.media_type === 'image' ? `<button class="btn btn-ghost btn-small" data-set-event-cover="${item.id}" ${item.is_cover || !item.is_published ? 'disabled' : ''}>${item.is_cover ? 'Selected cover' : 'Set cover'}</button>` : ''}
            <button class="btn btn-ghost btn-small" data-toggle-event-media="${item.id}">${item.is_published ? 'Hide' : 'Publish'}</button>
            <button class="btn btn-danger btn-small" data-delete-event-media="${item.id}">Delete</button>
          </div>
        </div>
      </article>`;
    }).join('');
    const dateValue = localDateValue(event.starts_at);
    $('#page-content').innerHTML = `
      <div class="media-manager-back"><button class="btn btn-ghost btn-small" data-back-media>← All events / Media Library</button></div>
      ${pageIntro(event.title, 'Event workspace · edit the story, manage the gallery and choose the public cover.', statusPill(event.status))}
      <section class="panel media-details-panel">
        <div class="panel-head"><div><h3>Event details</h3><p class="small">Changes here update the event detail page and archive card.</p></div><span class="eyebrow">01 / EVENT STORY</span></div>
        <form id="event-details-form" class="panel-body" data-event-id="${event.id}">
          <div class="form-grid">
            <label class="field">Event title<input name="title" maxlength="180" required value="${escapeHtml(event.title)}"></label>
            <label class="field">URL slug<input name="slug" maxlength="180" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value="${escapeHtml(event.slug)}"></label>
            <label class="field">Artist / performers<input name="artist_name" maxlength="160" value="${escapeHtml(event.artist_name || '')}"></label>
            <label class="field">Event type<input name="event_type" maxlength="80" value="${escapeHtml(event.event_type || '')}" placeholder="LIVE CONCERT"></label>
            <label class="field">Venue<input name="venue_name" maxlength="180" value="${escapeHtml(event.venue_name || '')}"></label>
            <label class="field">City / location<input name="city" maxlength="100" value="${escapeHtml(event.city || '')}"></label>
            <label class="field">Event date & time<input name="starts_at" type="datetime-local" required value="${dateValue}"></label>
            <label class="field">Public date label<input name="date_label" maxlength="80" value="${escapeHtml(event.date_label || '')}" placeholder="2021 or 14 November 2026"><small>Helpful for archive entries where only the year is known.</small></label>
            <label class="field">Doors open<input name="doors_open_at" type="datetime-local" value="${localDateValue(event.doors_open_at)}"></label>
            <label class="field">Event visibility<select name="status">${['draft','published','completed','cancelled'].map(value => `<option value="${value}" ${event.status === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
            <label class="field full">Event description<textarea name="description" maxlength="5000">${escapeHtml(event.description || '')}</textarea></label>
          </div>
          <div class="media-save-row"><span class="small">Draft events stay off the public site. Completed events appear in Our Events.</span><button class="btn btn-primary" type="submit">Save event details</button></div>
        </form>
      </section>
      <section class="panel media-upload-panel">
        <div class="panel-head"><div><h3>Upload to this event</h3><p class="small">Images and MP4 / WebM videos · up to 50 MB per file.</p></div><span class="eyebrow">02 / MEDIA UPLOAD</span></div>
        <form id="media-upload-form" class="panel-body" data-event-id="${event.id}">
          <label class="media-upload-drop"><span class="media-upload-icon">＋</span><strong>Add photos or videos</strong><small>Choose multiple files. Uploads to public events appear on the website automatically. Draft event media stays hidden.</small><input type="file" name="media_files" accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif,.heic,.heif,video/mp4,video/webm" multiple required></label>
          <div class="media-save-row"><span class="small">Uploads run one file at a time and can resume after network interruptions. Keep this tab open until the batch finishes.</span><button class="btn btn-primary" type="submit">Upload selected files</button></div>
          <div id="media-upload-progress" class="media-upload-progress hidden" aria-live="polite">
            <div class="media-upload-progress-head"><strong id="media-upload-progress-title">Preparing uploads…</strong><span id="media-upload-progress-count">0/0</span></div>
            <div class="media-upload-progress-track"><span id="media-upload-progress-bar"></span></div>
            <p id="media-upload-progress-note" class="small">Waiting to start.</p>
          </div>
        </form>
      </section>
      <section class="media-gallery-panel">
        <div class="media-gallery-heading">
          <div><span class="eyebrow">03 / EVENT GALLERY</span><h3>Gallery assets <span>${state.cache.eventMedia.length}</span></h3></div>
          <div class="media-gallery-controls">
            <div class="media-gallery-counts"><span>${state.cache.eventMedia.filter(item => item.is_published).length} published</span><span>${state.cache.eventMedia.filter(item => !item.is_published).length} hidden</span></div>
            ${state.cache.eventMedia.length ? `<div class="media-bulk-actions">
              <span id="media-selected-count" class="media-selection-count">0 selected</span>
              <button class="btn btn-ghost btn-small" data-select-all-event-media>Select all</button>
              <button class="btn btn-danger btn-small" data-delete-selected-event-media disabled>Delete selected</button>
              <button class="btn btn-primary btn-small" data-publish-selected-event-media disabled>Publish selected</button>
              <button class="btn btn-ghost btn-small" data-hide-selected-event-media disabled>Hide selected</button>
              ${state.cache.eventMedia.some(item => !item.is_published) && ['published','completed'].includes(event.status) ? '<button class="btn btn-primary btn-small" data-publish-all-event-media>Publish all hidden</button>' : ''}
            </div>` : ''}
          </div>
        </div>
        <div class="media-assets-grid">${mediaCards || '<div class="empty-panel">No media uploaded for this event yet.</div>'}</div>
      </section>`;
    updateMediaSelectionUI();
  }

  function openEventMediaManager(eventId) {
    state.selectedEventId = eventId;
    state.selectedMediaIds.clear();
    state.section = 'media';
    $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.section === 'media'));
    renderCurrentSection();
  }

  function mediaEditorForm(item) {
    return `<input type="hidden" name="id" value="${escapeHtml(item.id)}"><div class="form-grid">
      <label class="field full">Caption<input name="caption" maxlength="240" value="${escapeHtml(item.caption || '')}"></label>
      <label class="field full">Alt text<input name="alt_text" maxlength="240" value="${escapeHtml(item.alt_text || '')}"></label>
      <label class="field">Display order<input name="sort_order" type="number" step="1" value="${escapeHtml(item.sort_order ?? 0)}"></label>
      <label class="field">Visibility<select name="is_published"><option value="false" ${!item.is_published ? 'selected' : ''}>Hidden</option><option value="true" ${item.is_published ? 'selected' : ''}>Published</option></select></label>
    </div>`;
  }

  function openEventMediaEditor(mediaId) {
    const item = (state.cache.eventMedia || []).find(entry => entry.id === mediaId);
    if (!item) return;
    openDialog('Edit media asset', 'MEDIA LIBRARY / ASSET DETAILS', mediaEditorForm(item), saveEventMedia);
  }

  async function saveEventMedia(form) {
    const fd = new FormData(form);
    const id = String(fd.get('id') || '');
    const item = (state.cache.eventMedia || []).find(entry => entry.id === id);
    const isPublished = fd.get('is_published') === 'true';
    if (item?.is_cover && !isPublished) {
      const { error: coverError } = await state.sb.from('mj_event_media').update({ is_cover: false, updated_at: new Date().toISOString() }).eq('id', id);
      if (coverError) throw coverError;
    }
    const { error } = await state.sb.from('mj_event_media').update({
      caption: String(fd.get('caption') || '').trim() || null,
      alt_text: String(fd.get('alt_text') || '').trim(),
      sort_order: Number(fd.get('sort_order') || 0),
      is_published: isPublished,
      updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) throw error;
    closeDialog(); toast('Media details updated.'); await renderEventMediaManager(state.selectedEventId);
  }

  async function prepareEventUpload(file) {
    const extension = (file.name.split('.').pop() || '').toLowerCase();
    const isHeic = ['image/heic','image/heif'].includes((file.type || '').toLowerCase()) || ['heic','heif'].includes(extension);
    if (isHeic) {
      if (typeof window.heic2any !== 'function') throw new Error('HEIC converter did not load. Refresh the dashboard and try again.');
      const converted = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
      const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
      const name = file.name.replace(/\.(heic|heif)$/i, '') + '.jpg';
      return new File([jpegBlob], name, { type: 'image/jpeg', lastModified: file.lastModified });
    }
    return file;
  }

  async function stableEventMediaPath(eventId, originalFile, convertedFile) {
    const identity = [
      eventId, originalFile.name, originalFile.size,
      originalFile.lastModified, originalFile.type || ''
    ].join('|');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
    const fingerprint = [...new Uint8Array(digest)]
      .map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const extension = (convertedFile.name.split('.').pop() || 'bin')
      .toLowerCase().replace(/[^a-z0-9]/g, '');
    return `${eventId}/${fingerprint}.${extension}`;
  }

  async function uploadEventMediaTus(file, storagePath, onProgress, onChunkComplete, onConfirmed) {
    if (!window.tus?.Upload) {
      throw new Error('Resumable uploader did not load. Refresh the Admin and try again.');
    }
    const { data: sessionData, error: sessionError } = await state.sb.auth.getSession();
    if (sessionError) throw sessionError;
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) throw new Error('Admin session expired. Sign in again before uploading.');

    const projectRef = new URL(CFG.SUPABASE_URL).hostname.split('.')[0];
    const endpoint = `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;

    return new Promise((resolve, reject) => {
      let settled = false;
      let upload;
      const confirmTimer = setTimeout(() => {
        try { upload?.abort(false).catch(() => {}); } catch (_) {}
        const error = new Error('Storage did not confirm this file within 90 seconds. The file bytes may have been sent, but the server did not confirm the upload.');
        error.name = 'MediaUploadTimeoutError';
        finish(reject, error);
      }, 90000);
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(confirmTimer);
        callback(value);
      };

      upload = new window.tus.Upload(file, {
        endpoint,
        retryDelays: [0, 3000, 5000, 10000, 20000],
        headers: {
          authorization: `Bearer ${accessToken}`,
          apikey: CFG.SUPABASE_ANON_KEY,
          'x-upsert': 'true'
        },
        uploadDataDuringCreation: true,
        removeFingerprintOnSuccess: true,
        storeFingerprintForResuming: true,
        chunkSize: 6 * 1024 * 1024,
        metadata: {
          bucketName: 'mj-event-media',
          objectName: storagePath,
          contentType: file.type,
          cacheControl: '31536000'
        },
        onError(error) {
          const status = error?.originalResponse?.getStatus?.();
          const body = error?.originalResponse?.getBody?.();
          const detail = [error?.message, status ? `HTTP ${status}` : '', body || ''].filter(Boolean).join(' · ');
          finish(reject, new Error(detail || 'Resumable upload failed.'));
        },
        onProgress(bytesUploaded, bytesTotal) {
          onProgress?.(bytesUploaded, bytesTotal);
        },
        onChunkComplete(chunkSize, bytesAccepted, bytesTotal) {
          onChunkComplete?.(bytesAccepted, bytesTotal);
        },
        onSuccess() {
          onConfirmed?.(file.size, file.size);
          finish(resolve);
        }
      });

      upload.findPreviousUploads()
        .then(previousUploads => {
          if (previousUploads.length) {
            upload.resumeFromPreviousUpload(previousUploads[0]);
          }
          upload.start();
        })
        .catch(error => finish(reject, error));
    });
  }

  async function uploadEventMediaFile(file, storagePath, onProgress, onChunkComplete, onConfirmed) {
    // Supabase recommends standard uploads for files up to 6 MB and TUS for larger files.
    if (file.size <= 6 * 1024 * 1024) {
      const { error } = await state.sb.storage.from('mj-event-media').upload(storagePath, file, {
        cacheControl: '31536000',
        contentType: file.type,
        upsert: true
      });
      if (error) throw error;
      onConfirmed?.(file.size, file.size);
      return;
    }

    return uploadEventMediaTus(file, storagePath, onProgress, onChunkComplete, onConfirmed);
  }

  function withMediaUploadTimeout(promise, timeoutMs, message) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(message);
          error.name = 'MediaUploadTimeoutError';
          reject(error);
        }, timeoutMs);
      })
    ]).finally(() => clearTimeout(timer));
  }

  function updateMediaUploadProgress(index, total, fileName, percent, detail = '') {
    const panel = $('#media-upload-progress');
    if (!panel) return;
    panel.classList.remove('hidden');
    const title = $('#media-upload-progress-title');
    const count = $('#media-upload-progress-count');
    const bar = $('#media-upload-progress-bar');
    const note = $('#media-upload-progress-note');
    if (title) title.textContent = fileName;
    if (count) count.textContent = `${index}/${total}`;
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    if (note) note.textContent = detail;
  }

  async function uploadEventMedia(form) {
    const eventId = form.dataset.eventId;
    const input = form.querySelector('input[type="file"]');
    const files = [...(input?.files || [])];
    if (!files.length) throw new Error('Choose at least one photo or video.');
    const allowed = new Set(['image/jpeg','image/png','image/webp','image/avif','image/gif','video/mp4','video/webm']);
    const submit = form.querySelector('button[type="submit"]');
    const event = state.cache.activeMediaEvent || {};
    const publishOnUpload = ['published', 'completed'].includes(event.status);
    let hasCover = (state.cache.eventMedia || []).some(item => item.is_cover);
    let uploaded = 0;
    let skipped = 0;
    const failures = [];
    setBusy(submit, true, 'Preparing uploads…');
    updateMediaUploadProgress(0, files.length, 'Preparing selected files…', 0,
      `${files.length} file(s) queued. Keep this tab open until the upload finishes.`);

    try {
      // Upload up to four files concurrently instead of waiting for each file to finish.
      let nextUploadIndex = 0;
      const uploadWorker = async () => {
        while (true) {
          const index = nextUploadIndex++;
          if (index >= files.length) return;
          const originalFile = files[index];
          try {
          updateMediaUploadProgress(index, files.length, `Preparing: ${originalFile.name}`,
            (index / files.length) * 100,
            `File ${index + 1} of ${files.length} · ${(originalFile.size / 1024 / 1024).toFixed(1)} MB`);

          if (originalFile.size > 50 * 1024 * 1024) {
            throw new Error('File is larger than the 50 MB limit.');
          }

          const file = await prepareEventUpload(originalFile);
          if (!allowed.has(file.type)) {
            throw new Error('Unsupported format. Use JPG, PNG, WebP, GIF, MP4 or WebM.');
          }
          if (file.size > 50 * 1024 * 1024) {
            throw new Error('Converted file is larger than the 50 MB limit.');
          }

          const storagePath = await stableEventMediaPath(eventId, originalFile, file);
          const altText = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
          const alreadyAdded = (state.cache.eventMedia || []).some(item =>
            item.storage_path === storagePath
          );
          if (alreadyAdded) {
            skipped++;
            updateMediaUploadProgress(index + 1, files.length, `Already added: ${originalFile.name}`,
              ((index + 1) / files.length) * 100, 'Skipped — this file is already in this event gallery.');
            continue;
          }

          const mediaType = file.type.startsWith('video/') ? 'video' : 'image';
          updateMediaUploadProgress(index, files.length, `Uploading: ${originalFile.name}`,
            (index / files.length) * 100, 'Starting upload to Storage…');

          const showSentProgress = (bytesSent, bytesTotal) => {
            const sentPercent = bytesTotal ? (bytesSent / bytesTotal) * 100 : 0;
            const overallPercent = ((index + sentPercent / 100) / files.length) * 100;
            updateMediaUploadProgress(index + 1, files.length, `Sending: ${originalFile.name}`,
              overallPercent,
              sentPercent >= 100
                ? `100% sent · waiting for Storage confirmation · ${(bytesTotal / 1024 / 1024).toFixed(1)} MB`
                : `${sentPercent.toFixed(0)}% sent · ${(bytesSent / 1024 / 1024).toFixed(1)} / ${(bytesTotal / 1024 / 1024).toFixed(1)} MB`);
            if (submit) submit.textContent = `Uploading ${index + 1}/${files.length}…`;
          };
          const showAcceptedProgress = (bytesAccepted, bytesTotal) => {
            const acceptedPercent = bytesTotal ? (bytesAccepted / bytesTotal) * 100 : 0;
            const overallPercent = ((index + acceptedPercent / 100) / files.length) * 100;
            updateMediaUploadProgress(index + 1, files.length, `Storage confirmed: ${originalFile.name}`,
              overallPercent,
              `${acceptedPercent.toFixed(0)}% confirmed by Storage · saving gallery record next`);
          };

          await uploadEventMediaFile(file, storagePath, showSentProgress, showAcceptedProgress, () => {
            updateMediaUploadProgress(index + 1, files.length, `Storage confirmed: ${originalFile.name}`,
              ((index + 1) / files.length) * 100,
              'Storage confirmed the file. Saving it to the event gallery…');
          });

          const isCover = publishOnUpload && !hasCover && mediaType === 'image';
          updateMediaUploadProgress(index + 1, files.length, `Saving to gallery: ${originalFile.name}`,
            ((index + 1) / files.length) * 100,
            'File is safely in Storage. Waiting for the event gallery record…');

          let insertError = null;
          try {
            const insertResult = await withMediaUploadTimeout(
              state.sb.from('mj_event_media').insert({
                event_id: eventId, media_type: mediaType, storage_path: storagePath,
                alt_text: altText,
                is_published: publishOnUpload, is_cover: isCover,
                sort_order: (state.cache.eventMedia?.length || 0) + uploaded,
                created_by: state.user.id
              }),
              30000,
              'Storage accepted the file, but the event gallery database did not respond within 30 seconds. Refresh the gallery before retrying; the file may already have been registered.'
            );
            insertError = insertResult.error;
          } catch (error) {
            // Keep the storage object on a timeout because the insert may still complete server-side.
            if (error?.name !== 'MediaUploadTimeoutError') {
              await state.sb.storage.from('mj-event-media').remove([storagePath]);
            }
            throw error;
          }
          if (insertError) {
            await state.sb.storage.from('mj-event-media').remove([storagePath]);
            throw insertError;
          }

          uploaded++;
          if (isCover) hasCover = true;
          state.cache.eventMedia = state.cache.eventMedia || [];
          state.cache.eventMedia.push({
            event_id: eventId, media_type: mediaType, storage_path: storagePath,
            alt_text: altText, is_published: publishOnUpload, is_cover: isCover
          });
          updateMediaUploadProgress(index + 1, files.length, `Uploaded: ${originalFile.name}`,
            ((index + 1) / files.length) * 100, 'Saved to the event gallery.');
        } catch (error) {
          const message = error?.message || 'Upload failed.';
          failures.push(`${originalFile.name}: ${message}`);
          updateMediaUploadProgress(index + 1, files.length, `Failed: ${originalFile.name}`,
            ((index + 1) / files.length) * 100, message);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, files.length) }, () => uploadWorker()));
    } finally {
      setBusy(submit, false);
    }

    form.reset();
    if (uploaded || skipped) {
      toast(`${uploaded} uploaded · ${skipped} already in gallery${publishOnUpload ? ' · published' : ''}.`);
    }
    if (failures.length) {
      toast(`${failures.length} file(s) failed: ${failures.slice(0, 2).join(' · ')}`, 'error');
    }
    if (!uploaded && !skipped && !failures.length) throw new Error('No files were uploaded.');

    updateMediaUploadProgress(files.length, files.length, 'Upload batch finished', 100,
      `Finished: ${uploaded} uploaded, ${skipped} already present, ${failures.length} failed out of ${files.length}.`);
    await renderEventMediaManager(eventId);
  }
  function updateMediaSelectionUI() {
    const selectedCount = state.selectedMediaIds.size;
    const count = $('#media-selected-count');
    if (count) count.textContent = `${selectedCount} selected`;
    const canPublish = ['published', 'completed'].includes(state.cache.activeMediaEvent?.status);
    const publishButton = $('[data-publish-selected-event-media]');
    const hideButton = $('[data-hide-selected-event-media]');
    const deleteButton = $('[data-delete-selected-event-media]');
    if (publishButton) publishButton.disabled = selectedCount === 0 || !canPublish;
    if (hideButton) hideButton.disabled = selectedCount === 0;
    if (deleteButton) deleteButton.disabled = selectedCount === 0;
    const selectAllButton = $('[data-select-all-event-media]');
    if (selectAllButton) {
      const total = (state.cache.eventMedia || []).length;
      selectAllButton.textContent = total > 0 && selectedCount === total ? 'Deselect all' : 'Select all';
    }
  }

  function handleMediaSelectionChange(event) {
    const input = event.target;
    if (!input.matches?.('[data-select-event-media]')) return;
    const mediaId = input.dataset.selectEventMedia;
    if (input.checked) state.selectedMediaIds.add(mediaId);
    else state.selectedMediaIds.delete(mediaId);
    input.closest('.media-asset-card')?.classList.toggle('is-selected', input.checked);
    updateMediaSelectionUI();
  }

  function toggleAllEventMediaSelection() {
    const items = state.cache.eventMedia || [];
    const allSelected = items.length > 0 && state.selectedMediaIds.size === items.length;
    state.selectedMediaIds = allSelected ? new Set() : new Set(items.map(item => item.id));
    $$('[data-select-event-media]').forEach(input => {
      input.checked = state.selectedMediaIds.has(input.dataset.selectEventMedia);
      input.closest('.media-asset-card')?.classList.toggle('is-selected', input.checked);
    });
    updateMediaSelectionUI();
  }

  function clearEventMediaSelection() {
    state.selectedMediaIds.clear();
    $('[data-select-event-media]').forEach(input => {
      input.checked = false;
      input.closest('.media-asset-card')?.classList.remove('is-selected');
    });
    updateMediaSelectionUI();
  }

  async function deleteSelectedEventMedia(button) {
    const event = state.cache.activeMediaEvent || {};
    const mediaIds = [...state.selectedMediaIds];
    if (!mediaIds.length) return;
    const items = (state.cache.eventMedia || []).filter(item => mediaIds.includes(item.id));
    if (!window.confirm(`Permanently delete ${items.length} selected media item(s) from this event? Their files will also be removed. This cannot be undone.`)) return;
    setBusy(button, true, 'Deleting…');
    try {
      const storagePaths = items.map(item => item.storage_path).filter(Boolean);
      if (storagePaths.length) {
        const { error: storageError } = await state.sb.storage.from('mj-event-media').remove(storagePaths);
        if (storageError) throw storageError;
      }
      const { error } = await state.sb.from('mj_event_media').delete().eq('event_id', event.id).in('id', mediaIds);
      if (error) throw error;
      state.selectedMediaIds.clear();
      toast(`${items.length} selected media item(s) deleted.`);
      await renderEventMediaManager(event.id);
    } finally {
      setBusy(button, false);
    }
  }

  async function updateSelectedEventMedia(publish) {
    const event = state.cache.activeMediaEvent || {};
    const mediaIds = [...state.selectedMediaIds];
    if (!mediaIds.length) throw new Error('Select at least one media item first.');
    if (publish && !['published', 'completed'].includes(event.status)) {
      throw new Error('Publish or complete this event before publishing its gallery.');
    }
    const action = publish ? 'publish' : 'hide';
    if (!window.confirm(`${publish ? 'Publish' : 'Hide'} the ${mediaIds.length} selected media item(s) on the website?`)) return;
    const button = publish ? $('[data-publish-selected-event-media]') : $('[data-hide-selected-event-media]');
    setBusy(button, true, publish ? 'Publishing…' : 'Hiding…');
    try {
      const payload = { is_published: publish, updated_at: new Date().toISOString() };
      if (!publish) payload.is_cover = false;
      const { error } = await state.sb.from('mj_event_media')
        .update(payload)
        .eq('event_id', event.id)
        .in('id', mediaIds);
      if (error) throw error;
      state.selectedMediaIds.clear();
      toast(`${mediaIds.length} selected media item(s) ${publish ? 'published' : 'hidden'}.`);
      await renderEventMediaManager(event.id);
    } finally {
      setBusy(button, false);
    }
  }

  async function publishAllHiddenEventMedia() {
    const event = state.cache.activeMediaEvent || {};
    if (!['published', 'completed'].includes(event.status)) {
      throw new Error('Publish or complete this event first. Draft event galleries stay private.');
    }
    const hiddenCount = (state.cache.eventMedia || []).filter(item => !item.is_published).length;
    if (!hiddenCount) return toast('There are no hidden media items to publish.');
    if (!window.confirm(`Publish all ${hiddenCount} hidden media item(s) for this event?`)) return;
    const { error } = await state.sb.from('mj_event_media')
      .update({ is_published: true, updated_at: new Date().toISOString() })
      .eq('event_id', event.id)
      .eq('is_published', false);
    if (error) throw error;
    state.selectedMediaIds.clear();
    toast('All hidden media is now published on the website.');
    await renderEventMediaManager(event.id);
  }

  async function toggleEventMedia(mediaId) {
    const item = (state.cache.eventMedia || []).find(entry => entry.id === mediaId);
    if (!item) return;
    const next = !item.is_published;
    if (!next && item.is_cover) {
      const { error: coverError } = await state.sb.from('mj_event_media').update({ is_cover: false, updated_at: new Date().toISOString() }).eq('id', mediaId);
      if (coverError) throw coverError;
    }
    const { error } = await state.sb.from('mj_event_media').update({ is_published: next, updated_at: new Date().toISOString() }).eq('id', mediaId);
    if (error) throw error;
    toast(next ? 'Media published on the website.' : 'Media hidden from the website.');
    await renderEventMediaManager(state.selectedEventId);
  }

  async function setEventCover(mediaId) {
    const item = (state.cache.eventMedia || []).find(entry => entry.id === mediaId);
    if (!item || item.media_type !== 'image' || !item.is_published) throw new Error('Publish an image before selecting it as the cover.');
    const now = new Date().toISOString();
    const { error: clearError } = await state.sb.from('mj_event_media').update({ is_cover: false, updated_at: now }).eq('event_id', item.event_id);
    if (clearError) throw clearError;
    const { error } = await state.sb.from('mj_event_media').update({ is_cover: true, updated_at: now }).eq('id', mediaId);
    if (error) throw error;
    toast('Event cover image updated.');
    await renderEventMediaManager(state.selectedEventId);
  }

  async function deleteEventMedia(mediaId) {
    const item = (state.cache.eventMedia || []).find(entry => entry.id === mediaId);
    if (!item) return;
    if (!window.confirm('Delete this media item from the event gallery? This cannot be undone.')) return;
    if (item.storage_path) {
      const { error: storageError } = await state.sb.storage.from('mj-event-media').remove([item.storage_path]);
      if (storageError) throw storageError;
    }
    const { error } = await state.sb.from('mj_event_media').delete().eq('id', mediaId);
    if (error) throw error;
    toast('Media item deleted.');
    await renderEventMediaManager(state.selectedEventId);
  }

  async function handleMediaFormSubmit(event) {
    if (event.target.id === 'event-details-form') {
      event.preventDefault();
      const form = event.target;
      const fd = new FormData(form);
      const id = form.dataset.eventId;
      const title = String(fd.get('title') || '').trim();
      const slug = String(fd.get('slug') || '').trim();
      if (!title || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return toast('Enter an event title and a valid URL slug.', 'error');
      const startsAt = fd.get('starts_at');
      if (!startsAt) return toast('Event date is required.', 'error');
      const button = form.querySelector('button[type="submit"]');
      setBusy(button, true, 'Saving…');
      try {
        const payload = {
          title, slug,
          artist_name: String(fd.get('artist_name') || '').trim() || null,
          event_type: String(fd.get('event_type') || '').trim() || null,
          venue_name: String(fd.get('venue_name') || '').trim() || null,
          city: String(fd.get('city') || '').trim() || null,
          starts_at: new Date(startsAt).toISOString(),
          doors_open_at: fd.get('doors_open_at') ? new Date(fd.get('doors_open_at')).toISOString() : null,
          date_label: String(fd.get('date_label') || '').trim() || null,
          status: String(fd.get('status') || 'draft'),
          description: String(fd.get('description') || '').trim() || null,
          timezone: 'Africa/Cairo',
          updated_at: new Date().toISOString()
        };
        const { error } = await state.sb.from('mj_events').update(payload).eq('id', id);
        if (error) throw error;
        toast('Event details saved.');
        await renderEventMediaManager(id);
      } catch (error) {
        toast(error.message || 'Could not save event details.', 'error');
      } finally {
        setBusy(button, false);
      }
      return;
    }
    if (event.target.id === 'media-upload-form') {
      event.preventDefault();
      try { await uploadEventMedia(event.target); }
      catch (error) { console.error(error); toast(error.message || 'Upload failed.', 'error'); }
    }
  }

  async function renderTicketCategories() {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading ticket categories…</div>';
    const [{ data: categories, error }, { data: events, error: eventsError }] = await Promise.all([
      state.sb.from('mj_ticket_categories').select('*').order('event_id').order('sort_order'),
      state.sb.from('mj_events').select('id,title,slug').order('starts_at')
    ]);
    if (error) return showPageError(error, 'Could not load ticket categories.');
    if (eventsError) return showPageError(eventsError, 'Could not load events.');
    state.cache.categories = categories || []; state.cache.events = events || [];
    const eventMap = Object.fromEntries((events || []).map(e => [e.id, e.title]));
    const rows = (categories || []).map(c => `<tr><td><strong>${escapeHtml(c.name)}</strong><div class="muted small">${escapeHtml(eventMap[c.event_id] || 'Unknown event')}</div></td><td>${money(c.price)}</td><td>${c.quantity_total}</td><td>${c.quantity_reserved}</td><td>${c.quantity_sold}</td><td>${statusPill(c.is_active ? 'active' : 'inactive')}</td><td><button class="btn btn-ghost btn-small" data-edit-category="${c.id}">Edit</button></td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Ticket categories', 'Set ticket tiers and sellable inventory. Reserved and sold counts are system-managed.', '<button class="btn btn-primary" data-new-category>+ New category</button>')}${tablePanel(searchToolbar('Search ticket categories…'), ['Category / event','Price','Total','Reserved','Sold','Availability','Actions'], rows, 'No ticket categories yet.')}`;
  }

  function categoryForm(category = {}) {
    const options = (state.cache.events || []).map(e => `<option value="${e.id}" ${category.event_id === e.id ? 'selected' : ''}>${escapeHtml(e.title)}</option>`).join('');
    return `<input type="hidden" name="id" value="${escapeHtml(category.id || '')}"><div class="form-grid">
      <label class="field full">Event<select name="event_id" required><option value="">Choose event…</option>${options}</select></label>
      <label class="field">Ticket category<input name="name" required maxlength="100" value="${escapeHtml(category.name || '')}" placeholder="VIP"></label>
      <label class="field">Price (EGP)<input name="price" required type="number" min="0.01" step="0.01" value="${escapeHtml(category.price ?? '')}"></label>
      <label class="field">Total quantity<input name="quantity_total" required type="number" min="0" step="1" value="${escapeHtml(category.quantity_total ?? 0)}"></label>
      <label class="field">Display order<input name="sort_order" type="number" step="1" value="${escapeHtml(category.sort_order ?? 0)}"></label>
      <label class="field">Sales start<input name="sales_start_at" type="datetime-local" value="${localDateValue(category.sales_start_at)}"></label>
      <label class="field">Sales end<input name="sales_end_at" type="datetime-local" value="${localDateValue(category.sales_end_at)}"></label>
      <label class="field full">Description<textarea name="description" maxlength="1000">${escapeHtml(category.description || '')}</textarea></label>
      <label class="check-field full"><input name="is_active" type="checkbox" ${category.is_active !== false ? 'checked' : ''}> Category is active and can be shown on the event page</label>
      ${category.id ? `<div class="field full"><small>Currently reserved: ${category.quantity_reserved} · sold: ${category.quantity_sold}. New total cannot be lower than these committed tickets combined.</small></div>` : ''}
    </div>`;
  }

  async function saveCategory(form) {
    const fd = new FormData(form); const id = String(fd.get('id') || '');
    const quantityTotal = Number(fd.get('quantity_total'));
    const existing = (state.cache.categories || []).find(c => String(c.id) === id);
    if (existing && quantityTotal < Number(existing.quantity_reserved) + Number(existing.quantity_sold)) throw new Error('Total quantity cannot be lower than reserved + sold tickets.');
    const payload = {
      event_id: String(fd.get('event_id')),
      name: String(fd.get('name') || '').trim(),
      price: Number(fd.get('price')),
      quantity_total: quantityTotal,
      sort_order: Number(fd.get('sort_order') || 0),
      sales_start_at: fd.get('sales_start_at') ? new Date(fd.get('sales_start_at')).toISOString() : null,
      sales_end_at: fd.get('sales_end_at') ? new Date(fd.get('sales_end_at')).toISOString() : null,
      description: String(fd.get('description') || '').trim() || null,
      is_active: fd.get('is_active') === 'on',
      currency: 'EGP',
    };
    if (!payload.event_id || !payload.name || !Number.isFinite(payload.price) || !Number.isInteger(quantityTotal) || quantityTotal < 0) throw new Error('Check the event, category name, price and quantity.');
    const result = id
      ? await state.sb.from('mj_ticket_categories').update(payload).eq('id', id)
      : await state.sb.from('mj_ticket_categories').insert(payload);
    if (result.error) throw result.error;
    closeDialog(); toast('Ticket category saved.'); await renderTicketCategories();
  }

  async function renderBookings() {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading bookings…</div>';
    const [{ data: bookings, error }, { data: events, error: eventsError }, { count: expiredCount, error: expiredCountError }] = await Promise.all([
      state.sb.from('mj_bookings').select('*').order('created_at', { ascending: false }).limit(500),
      state.sb.from('mj_events').select('id,title,slug'),
      state.sb.from('mj_bookings').select('id', { count: 'exact', head: true }).eq('status', 'expired')
    ]);
    if (error) return showPageError(error, 'Could not load bookings.');
    if (eventsError) return showPageError(eventsError, 'Could not load event names.');
    if (expiredCountError) return showPageError(expiredCountError, 'Could not count expired bookings.');
    const eventMap = Object.fromEntries((events || []).map(e => [e.id, e.title]));
    state.cache.bookings = bookings || [];
    state.cache.events = events || [];
    const rows = state.cache.bookings.map(b => `<tr data-booking-status="${escapeHtml(b.status)}"><td><strong class="code-cell">${escapeHtml(b.booking_code)}</strong></td><td><strong>${escapeHtml(b.customer_name)}</strong><div class="muted small">${escapeHtml(b.customer_phone)}</div></td><td>${escapeHtml(eventMap[b.event_id] || '—')}</td><td>${money(b.total_amount)}</td><td>${statusPill(b.status)}</td><td>${dateTime(b.expires_at)}</td><td>${dateTime(b.created_at)}</td><td><div class="row-actions"><button class="btn btn-ghost btn-small" data-booking-detail="${b.id}">Details</button>${b.status === 'expired' ? `<button class="btn btn-danger btn-small" data-delete-expired-booking="${b.id}">Delete</button>` : ''}</div></td></tr>`).join('');
    const deleteAction = `<button class="btn btn-danger" data-delete-expired-bookings ${expiredCount ? '' : 'disabled'}>Delete expired (${expiredCount || 0})</button>`;
    const statusFilter = `<select class="filter-select" data-booking-status-filter aria-label="Filter bookings by status"><option value="all">All statuses</option><option value="pending_payment">Pending payment</option><option value="payment_submitted">Payment submitted</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option><option value="expired">Expired</option><option value="cancelled">Cancelled</option></select>`;
    $('#page-content').innerHTML = `${pageIntro('Bookings', 'Review reservations and clean up expired records. Bookings linked to payments or issued tickets are protected.', deleteAction)}${tablePanel(searchToolbar('Search code, customer or phone…', statusFilter), ['Booking','Customer','Event','Total','Status','Expires','Created','Actions'], rows, 'No bookings have been created yet.')}`;
  }

  async function deleteExpiredBookings(bookingIds = null, button = null) {
    const selectedIds = Array.isArray(bookingIds) && bookingIds.length ? bookingIds : null;
    const selectedBooking = selectedIds?.length === 1
      ? (state.cache.bookings || []).find(item => item.id === selectedIds[0])
      : null;
    const prompt = selectedBooking
      ? `Permanently delete expired booking ${selectedBooking.booking_code}? This cannot be undone. Any booking linked to a payment or issued ticket will be kept.`
      : 'Permanently delete all eligible expired bookings? This cannot be undone. Any booking linked to a payment or issued ticket will be kept.';
    if (!window.confirm(prompt)) return;
    setBusy(button, true, 'Deleting…');
    try {
      const { data, error } = await state.sb.rpc('mj_admin_delete_expired_bookings', {
        p_booking_ids: selectedIds
      });
      if (error) throw error;
      const deleted = Number(data || 0);
      toast(deleted
        ? `${deleted} expired booking${deleted === 1 ? '' : 's'} deleted.`
        : 'No eligible expired bookings were deleted. Records linked to payments or issued tickets are kept.');
      await renderBookings();
    } finally {
      setBusy(button, false);
    }
  }

  async function showBookingDetail(id) {
    const booking = (state.cache.bookings || []).find(b => b.id === id);
    if (!booking) return;
    const [{ data: items, error: itemError }, { data: payments, error: paymentError }, { data: categories, error: categoryError }] = await Promise.all([
      state.sb.from('mj_booking_items').select('*').eq('booking_id', id),
      state.sb.from('mj_payments').select('*').eq('booking_id', id).order('created_at', { ascending: false }),
      state.sb.from('mj_ticket_categories').select('id,name').eq('event_id', booking.event_id)
    ]);
    if (itemError || paymentError || categoryError) return toast(itemError?.message || paymentError?.message || categoryError?.message || 'Could not load booking details.', 'error');
    const event = (state.cache.events || []).find(e => e.id === booking.event_id);
    const categoryMap = Object.fromEntries((categories || []).map(category => [category.id, category.name]));
    const canIssueTestTickets = event?.slug?.startsWith('test-event-') && booking.status === 'pending_payment' && !(payments || []).length;
    const testIssueAction = canIssueTestTickets
      ? `<div class="notice-inline" style="margin-top:18px"><strong>Test-only action.</strong> Issues clearly marked TEST QR tickets without recording or approving any payment. Available only for test-event bookings.</div><button class="btn btn-primary" style="margin-top:12px" data-issue-test-tickets="${escapeHtml(booking.id)}">Issue TEST QR tickets (no payment)</button>`
      : '';
    const html = `<div class="quick-list"><div class="quick-row"><span>Booking code</span><strong>${escapeHtml(booking.booking_code)}</strong></div><div class="quick-row"><span>Customer</span><strong>${escapeHtml(booking.customer_name)} · ${escapeHtml(booking.customer_phone)}</strong></div><div class="quick-row"><span>Event</span><strong>${escapeHtml(event?.title || '—')}</strong></div><div class="quick-row"><span>Status</span>${statusPill(booking.status)}</div><div class="quick-row"><span>Total</span><strong>${money(booking.total_amount)}</strong></div></div><h3 style="margin:20px 0 8px">Items</h3>${(items || []).map(i => `<div class="quick-row"><span>${escapeHtml(categoryMap[i.ticket_category_id] || `Category #${i.ticket_category_id}`)} × ${i.quantity}</span><strong>${money(i.line_total ?? Number(i.unit_price)*Number(i.quantity))}</strong></div>`).join('') || '<p class="small muted">No line items.</p>'}<h3 style="margin:20px 0 8px">Payments</h3>${(payments || []).map(p => `<div class="quick-row"><span>${escapeHtml(p.payment_method_code)} · ${statusPill(p.status)}</span><strong>${money(p.amount)}</strong></div>`).join('') || '<p class="small muted">No payment submissions.</p>'}${testIssueAction}`;
    openDialog('Booking details', booking.booking_code, html, null);
    $('#editor-form button[type="submit"]').classList.add('hidden');
  }

  async function renderPayments() {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading payments…</div>';
    const [{ data: payments, error }, { data: bookings, error: bookingError }] = await Promise.all([
      state.sb.from('mj_payments').select('*').order('created_at', { ascending: false }).limit(500),
      state.sb.from('mj_bookings').select('id,booking_code,customer_name,customer_phone,event_id,total_amount')
    ]);
    if (error) return showPageError(error, 'Could not load payments.');
    if (bookingError) return showPageError(bookingError, 'Could not load booking references.');
    const bmap = Object.fromEntries((bookings || []).map(b => [b.id, b]));
    state.cache.payments = payments || [];
    const rows = state.cache.payments.map(p => {
      const b = bmap[p.booking_id] || {};
      const canReview = p.status === 'pending_review';
      return `<tr><td><strong class="code-cell">${escapeHtml(b.booking_code || p.booking_id)}</strong></td><td><strong>${escapeHtml(b.customer_name || '—')}</strong><div class="muted small">${escapeHtml(b.customer_phone || '')}</div></td><td>${escapeHtml(p.payment_method_code)}</td><td>${money(p.amount)}</td><td>${statusPill(p.status)}</td><td>${dateTime(p.submitted_at)}</td><td>${p.proof_path ? `<button class="btn btn-ghost btn-small" data-proof="${escapeHtml(p.proof_path)}">View proof</button>` : '—'}</td><td>${canReview ? `<div class="row-actions"><button class="btn btn-success btn-small" data-review-payment="${p.id}" data-decision="approve">Approve</button><button class="btn btn-danger btn-small" data-review-payment="${p.id}" data-decision="reject">Reject</button></div>` : escapeHtml(p.review_note || 'Reviewed')}</td></tr>`;
    }).join('');
    const pending = state.cache.payments.filter(p => p.status === 'pending_review').length;
    $('#pending-badge').textContent = pending; $('#pending-badge').classList.toggle('hidden', pending === 0);
    $('#page-content').innerHTML = `${pageIntro('Payments', 'Review customer transfer proofs. Approval issues one unique digital ticket per admission.', '<span class="pill amber">Manual verification required</span>')}${tablePanel(searchToolbar('Search booking or payment…'), ['Booking','Customer','Method','Amount','Status','Submitted','Proof','Review'], rows, 'No payment submissions yet.')}`;
  }

  async function viewProof(path) {
    const { data, error } = await state.sb.storage.from('mj-payment-proofs').createSignedUrl(path, 180);
    if (error || !data?.signedUrl) return toast(error?.message || 'Could not open proof.', 'error');
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  async function reviewPayment(paymentId, decision) {
    const note = decision === 'reject' ? window.prompt('Add a reason for rejecting this payment (required):', '') : window.prompt('Optional approval note:', '');
    if (note === null) return;
    if (decision === 'reject' && !note.trim()) return toast('A rejection note is required by the admin workflow.', 'error');
    const confirmed = window.confirm(`${decision === 'approve' ? 'Approve payment and issue tickets' : 'Reject payment and release reserved tickets'}?`);
    if (!confirmed) return;
    const { data, error } = await state.sb.functions.invoke('mj-review-payment', { body: { payment_id: paymentId, decision, review_note: note.trim() } });
    if (error) {
      let message = error.message;
      try { const body = await error.context?.json(); if (body?.error) message = body.error; } catch (_) {}
      throw new Error(message || 'Payment review failed.');
    }
    toast(decision === 'approve' ? `Payment approved. ${data?.result?.issued_tickets ?? 0} tickets issued.` : 'Payment rejected; reserved inventory released.');
    await renderPayments();
  }

  async function issueTestTickets(bookingId) {
    const confirmed = window.confirm(
      'Issue TEST QR tickets for this published test event booking? No payment will be created or approved. The test booking will be marked confirmed and its reserved inventory will be converted to test tickets.'
    );
    if (!confirmed) return;
    const { data, error } = await state.sb.functions.invoke('mj-test-issue-tickets', {
      body: { booking_id: bookingId }
    });
    if (error) {
      let message = error.message || 'Could not issue test tickets.';
      try { const payload = await error.context?.json(); if (payload?.error) message = payload.error; } catch (_) {}
      throw new Error(message);
    }
    const result = data?.result || {};
    toast(`Issued ${result.issued_tickets || 0} TEST QR tickets. No payment was recorded.`);
    closeDialog();
    await navigate('tickets');
  }

  async function renderTickets() {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading tickets…</div>';
    const { data, error } = await state.sb.from('mj_tickets').select('*').order('issued_at', { ascending: false }).limit(500);
    if (error) return showPageError(error, 'Could not load tickets.');
    state.cache.tickets = data || [];
    const rows = state.cache.tickets.map(t => `<tr><td><strong class="code-cell">${escapeHtml(t.ticket_code)}</strong>${t.is_test ? '<div style="margin-top:4px"><span class="pill amber">TEST / NO PAYMENT</span></div>' : ''}</td><td class="code-cell">${escapeHtml(t.qr_token)}</td><td>${statusPill(t.status)}</td><td>${dateTime(t.issued_at)}</td><td><button class="btn btn-ghost btn-small" data-ticket-qr="${t.id}">Show QR</button></td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Tickets & check-in', 'Review issued tickets or validate a QR token at the venue gate. Each ticket can be checked in once.')}
      <section class="panel" style="margin-bottom:16px"><div class="panel-head"><h3>Gate check-in</h3><span class="pill blue">AAL2 admin required</span></div><div class="panel-body"><form id="checkin-form"><div class="checkin-box"><input name="qr_token" required placeholder="Scan or paste QR token UUID"><input name="gate_label" maxlength="100" placeholder="Gate label (e.g. Main gate)"><button class="btn btn-primary" type="submit">Validate ticket</button></div></form><p class="small">A successful check-in changes the ticket status and stores the signed-in admin as the operator. Reused tickets are rejected.</p></div></section>
      ${tablePanel(searchToolbar('Search ticket code or QR token…'), ['Ticket code','QR token','Status','Issued','QR'], rows, 'No tickets issued yet.')}`;
  }

  function showTicketQr(ticketId) {
    const ticket = (state.cache.tickets || []).find(t => t.id === ticketId);
    if (!ticket) return;
    openDialog('Digital ticket QR', ticket.ticket_code, `<div style="display:grid;justify-items:center;gap:14px;padding:8px"><div id="ticket-qr-image" style="padding:14px;background:#fff;border:1px solid #eee;border-radius:12px;min-height:228px;min-width:228px;display:grid;place-items:center"></div><strong class="code-cell">${escapeHtml(ticket.ticket_code)}</strong><span class="small muted">Status: ${escapeHtml(ticket.status)}</span><span class="small muted">Scan this QR at the gate. Keep the token private; it grants admission after successful validation.</span></div>`, null);
    $('#editor-form button[type="submit"]').classList.add('hidden');
    const target = $('#ticket-qr-image');
    if (window.QRCode) {
      new QRCode(target, { text: ticket.qr_token, width: 220, height: 220, correctLevel: QRCode.CorrectLevel.M });
    } else {
      target.textContent = 'QR library unavailable. Token: ' + ticket.qr_token;
      toast('QR rendering library did not load. The token is still shown as text.', 'error');
    }
  }

  async function checkInTicket(form) {
    const fd = new FormData(form); const qrToken = String(fd.get('qr_token') || '').trim();
    const gate = String(fd.get('gate_label') || '').trim();
    const { data, error } = await state.sb.functions.invoke('mj-checkin-ticket', { body: { qr_token: qrToken, gate_label: gate || null } });
    if (error) {
      let message = error.message;
      try { const body = await error.context?.json(); if (body?.error) message = body.error; } catch (_) {}
      throw new Error(message || 'Check-in failed.');
    }
    toast(`Ticket checked in: ${data?.ticket?.ticket_code || 'success'}`);
    form.reset(); await renderTickets();
  }

  async function renderPaymentMethods() {
    const { data, error } = await state.sb.from('mj_payment_methods').select('*').order('sort_order');
    if (error) return showPageError(error, 'Could not load payment methods.');
    state.cache.paymentMethods = data || [];
    const rows = state.cache.paymentMethods.map(m => `<tr><td><strong>${escapeHtml(m.label)}</strong><div class="muted small">${escapeHtml(m.code)} · ${escapeHtml(m.method_type)}</div></td><td>${escapeHtml(m.payee_label || 'Not set')}</td><td>${escapeHtml(m.payee_identifier || 'Not set')}</td><td>${statusPill(m.is_active ? 'active' : 'inactive')}</td><td><button class="btn btn-ghost btn-small" data-edit-payment-method="${escapeHtml(m.code)}">Edit</button></td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Payment methods', 'Configure the receiving details shown to ticket buyers. Keep methods inactive until MJ confirms the account details.')}
      <div class="notice-inline">InstaPay and Mobile Wallet are seeded as inactive. Do not activate a method with placeholder or unverified receiving details.</div>
      ${tablePanel('', ['Method','Payee label','Receiving identifier','Status','Actions'], rows, 'No payment methods configured.')}`;
  }

  function paymentMethodForm(method) {
    return `<input type="hidden" name="code" value="${escapeHtml(method.code)}"><div class="form-grid">
      <label class="field">Display label<input name="label" required maxlength="80" value="${escapeHtml(method.label)}"></label>
      <label class="field">Method type<select name="method_type"><option value="instapay" ${method.method_type === 'instapay' ? 'selected' : ''}>InstaPay</option><option value="mobile_wallet" ${method.method_type === 'mobile_wallet' ? 'selected' : ''}>Mobile wallet</option></select></label>
      <label class="field">Payee name<input name="payee_label" maxlength="120" value="${escapeHtml(method.payee_label || '')}"></label>
      <label class="field">Account / wallet identifier<input name="payee_identifier" maxlength="120" value="${escapeHtml(method.payee_identifier || '')}"></label>
      <label class="field">Display order<input name="sort_order" type="number" value="${escapeHtml(method.sort_order)}"></label>
      <label class="field full">Customer instructions<textarea name="instructions" maxlength="1500">${escapeHtml(method.instructions || '')}</textarea></label>
      <label class="check-field full"><input type="checkbox" name="is_active" ${method.is_active ? 'checked' : ''}> Active at checkout</label>
      <div class="field full"><small>Activation is blocked unless payee label, receiving identifier and instructions are filled in. This dashboard does not verify incoming transfers automatically.</small></div>
    </div>`;
  }

  async function savePaymentMethod(form) {
    const fd = new FormData(form);
    const payload = {
      code: String(fd.get('code')),
      label: String(fd.get('label') || '').trim(),
      method_type: String(fd.get('method_type')),
      payee_label: String(fd.get('payee_label') || '').trim() || null,
      payee_identifier: String(fd.get('payee_identifier') || '').trim() || null,
      instructions: String(fd.get('instructions') || '').trim() || null,
      sort_order: Number(fd.get('sort_order') || 0),
      is_active: fd.get('is_active') === 'on',
    };
    if (payload.is_active && (!payload.payee_label || !payload.payee_identifier || !payload.instructions)) throw new Error('Fill in the payee name, receiving identifier and customer instructions before activation.');
    const { error } = await state.sb.from('mj_payment_methods').update(payload).eq('code', payload.code);
    if (error) throw error;
    closeDialog(); toast('Payment method updated.'); await renderPaymentMethods();
  }

  async function renderProducts() {
    $('#page-content').innerHTML = '<div class="loading-panel"><span class="spinner"></span>Loading products…</div>';
    const [{ data, error }, { data: cats, error: catError }] = await Promise.all([
      state.sb.from('products').select('*').order('sort_order').order('created_at', { ascending: false }),
      state.sb.from('categories').select('id,name').order('sort_order')
    ]);
    if (error) return showPageError(error, 'Could not load products.');
    if (catError) return showPageError(catError, 'Could not load categories.');
    state.cache.products = data || []; state.cache.productCategories = cats || [];
    const cmap = Object.fromEntries((cats || []).map(c => [c.id, c.name]));
    const rows = state.cache.products.map(p => `<tr><td><strong>${escapeHtml(p.name)}</strong><div class="muted small">${escapeHtml(p.slug)}</div></td><td>${escapeHtml(cmap[p.category_id] || 'Uncategorized')}</td><td>${p.price == null ? '—' : money(p.price)}</td><td>${statusPill(p.is_published ? 'published' : 'draft')}</td><td>${p.sort_order}</td><td><button class="btn btn-ghost btn-small" data-edit-product="${p.id}">Edit</button></td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Products', 'Manage Senioro product details and publication status. Product images and variants remain in their existing related tables.', '<button class="btn btn-primary" data-new-product>+ New product</button>')}${tablePanel(searchToolbar('Search products…'), ['Product','Category','Price','Visibility','Order','Actions'], rows, 'No products found.')}`;
  }

  function productForm(product = {}) {
    const options = (state.cache.productCategories || []).map(c => `<option value="${c.id}" ${String(product.category_id) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
    return `<input type="hidden" name="id" value="${escapeHtml(product.id || '')}"><div class="form-grid">
      <label class="field">Product name<input name="name" required maxlength="180" value="${escapeHtml(product.name || '')}"></label>
      <label class="field">URL slug<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value="${escapeHtml(product.slug || '')}"></label>
      <label class="field">Category<select name="category_id"><option value="">Uncategorized</option>${options}</select></label>
      <label class="field">Price (EGP)<input name="price" type="number" min="0" step="0.01" value="${escapeHtml(product.price ?? '')}"></label>
      <label class="field">Sort order<input name="sort_order" type="number" step="1" value="${escapeHtml(product.sort_order ?? 0)}"></label>
      <label class="check-field"><input type="checkbox" name="is_published" ${product.is_published ? 'checked' : ''}> Published on store</label>
      <label class="field full">Description<textarea name="description" maxlength="5000">${escapeHtml(product.description || '')}</textarea></label>
    </div>`;
  }

  async function saveProduct(form) {
    const fd = new FormData(form); const id = String(fd.get('id') || '');
    const title = String(fd.get('name') || '').trim();
    const slug = String(fd.get('slug') || '').trim() || slugify(title);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Product slug must use lowercase letters, numbers and hyphens.');
    const rawPrice = String(fd.get('price') || '').trim();
    const payload = {
      name: title, slug,
      category_id: fd.get('category_id') ? Number(fd.get('category_id')) : null,
      price: rawPrice === '' ? null : Number(rawPrice),
      sort_order: Number(fd.get('sort_order') || 0),
      is_published: fd.get('is_published') === 'on',
      description: String(fd.get('description') || '').trim() || null,
    };
    if (payload.price !== null && (!Number.isFinite(payload.price) || payload.price < 0)) throw new Error('Product price must be zero or higher.');
    const result = id ? await state.sb.from('products').update(payload).eq('id', id) : await state.sb.from('products').insert(payload);
    if (result.error) throw result.error;
    closeDialog(); toast('Product saved.'); await renderProducts();
  }

  async function renderProductCategories() {
    const { data, error } = await state.sb.from('categories').select('*').order('sort_order').order('name');
    if (error) return showPageError(error, 'Could not load Senioro categories.');
    state.cache.srCategories = data || [];
    const rows = state.cache.srCategories.map(c => `<tr><td><strong>${escapeHtml(c.name)}</strong></td><td class="code-cell">${escapeHtml(c.slug)}</td><td>${c.sort_order}</td><td>${statusPill(c.is_published ? 'published' : 'draft')}</td><td><button class="btn btn-ghost btn-small" data-edit-sr-category="${c.id}">Edit</button></td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Product categories', 'Organize products into published and draft categories.', '<button class="btn btn-primary" data-new-sr-category>+ New category</button>')}${tablePanel(searchToolbar('Search categories…'), ['Category','Slug','Sort order','Visibility','Actions'], rows, 'No product categories found.')}`;
  }

  function srCategoryForm(category = {}) {
    return `<input type="hidden" name="id" value="${escapeHtml(category.id || '')}"><div class="form-grid">
      <label class="field">Category name<input name="name" required maxlength="120" value="${escapeHtml(category.name || '')}"></label>
      <label class="field">URL slug<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value="${escapeHtml(category.slug || '')}"></label>
      <label class="field">Sort order<input name="sort_order" type="number" step="1" value="${escapeHtml(category.sort_order ?? 0)}"></label>
      <label class="check-field"><input type="checkbox" name="is_published" ${category.is_published ? 'checked' : ''}> Published</label>
    </div>`;
  }

  async function openSrCategoryEditor(id = '') {
    if (!state.cache.srCategories) {
      const { data, error } = await state.sb.from('categories').select('*').order('sort_order');
      if (error) throw error;
      state.cache.srCategories = data || [];
    }
    const category = state.cache.srCategories.find(c => String(c.id) === String(id)) || {};
    openDialog(id ? 'Edit product category' : 'Create product category', 'SENIORO / CATEGORIES', srCategoryForm(category), saveSrCategory);
  }

  async function saveSrCategory(form) {
    const fd = new FormData(form); const id = String(fd.get('id') || '');
    const name = String(fd.get('name') || '').trim();
    const slug = String(fd.get('slug') || '').trim() || slugify(name);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Category slug must use lowercase letters, numbers and hyphens.');
    const payload = { name, slug, sort_order: Number(fd.get('sort_order') || 0), is_published: fd.get('is_published') === 'on' };
    const result = id ? await state.sb.from('categories').update(payload).eq('id', id) : await state.sb.from('categories').insert(payload);
    if (result.error) throw result.error;
    closeDialog(); toast('Category saved.'); await renderProductCategories();
  }

  async function renderOrders() {
    const { data, error } = await state.sb.from('orders').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) return showPageError(error, 'Could not load Senioro orders.');
    state.cache.orders = data || [];
    const rows = state.cache.orders.map(o => {
      const next = o.status === 'new' ? 'confirmed' : o.status === 'confirmed' ? 'delivered' : null;
      return `<tr><td><strong class="code-cell">${escapeHtml(o.order_code)}</strong></td><td><strong>${escapeHtml(o.customer_name)}</strong><div class="muted small">${escapeHtml(o.customer_phone)}</div></td><td>${money(o.total)}</td><td>${escapeHtml(o.payment_method)}</td><td>${statusPill(o.status)}</td><td>${dateTime(o.created_at)}</td><td>${next ? `<button class="btn btn-ghost btn-small" data-order-status="${o.id}" data-next-status="${next}">Mark ${next}</button>` : '—'}</td></tr>`;
    }).join('');
    $('#page-content').innerHTML = `${pageIntro('Orders', 'Manage existing Senioro orders. Available statuses in this database are new, confirmed and delivered.')}${tablePanel(searchToolbar('Search order code, customer or phone…'), ['Order','Customer','Total','Payment','Status','Created','Next action'], rows, 'No orders found.')}`;
  }

  async function changeOrderStatus(id, status) {
    if (!['new','confirmed','delivered'].includes(status)) throw new Error('Unsupported Senioro order status.');
    if (!window.confirm(`Change this order status to ${status}?`)) return;
    const { error } = await state.sb.from('orders').update({ status }).eq('id', id);
    if (error) throw error;
    toast('Order status updated.'); await renderOrders();
  }

  async function renderInventory() {
    const [{ data: variants, error }, { data: products, error: productError }, { data: low, error: lowError }] = await Promise.all([
      state.sb.from('product_variants').select('*').order('product_id').order('color').order('size').limit(1000),
      state.sb.from('products').select('id,name').order('sort_order'),
      state.sb.from('low_stock_variants').select('variant_id,stock_quantity,stock_status')
    ]);
    if (error || productError || lowError) return showPageError(error || productError || lowError, 'Could not load inventory.');
    state.cache.variants = variants || [];
    state.cache.inventoryProducts = products || [];
    const pmap = Object.fromEntries((products || []).map(p => [p.id, p.name]));
    const lowIds = new Set((low || []).map(x => x.variant_id));
    const rows = state.cache.variants.map(v => `<tr><td><strong>${escapeHtml(pmap[v.product_id] || `Product #${v.product_id}`)}</strong><div class="muted small">Variant #${v.id}</div></td><td>${escapeHtml(v.color || '—')}</td><td>${escapeHtml(v.size || '—')}</td><td><strong>${v.stock_quantity}</strong>${lowIds.has(v.id) ? ' &nbsp; <span class="pill amber">Low stock</span>' : ''}</td><td>${statusPill(v.is_active ? 'active' : 'inactive')}</td><td><button class="btn btn-ghost btn-small" data-edit-variant="${v.id}">Adjust</button></td></tr>`).join('');
    const addAction = products?.length ? '<button class="btn btn-primary" data-new-variant>+ Add size / variant</button>' : '';
    const note = products?.length ? 'Add size and color variants, set stock, or adjust existing inventory.' : 'Create a product first. Then you can add its sizes and stock here.';
    $('#page-content').innerHTML = `${pageIntro('Inventory', note, addAction)}${tablePanel(searchToolbar('Search product, color or size…'), ['Product','Color','Size','Stock','Status','Action'], rows, 'No product variants found. Add a variant to start tracking stock.')}`;
  }

  function variantForm(variant = {}) {
    const products = state.cache.inventoryProducts || [];
    const selectedProduct = variant.product_id ?? products[0]?.id ?? '';
    const productOptions = products.map(p => `<option value="${p.id}" ${String(selectedProduct) === String(p.id) ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('');
    const sizes = ['M', 'L', 'XL', 'XXL'];
    if (variant.size && !sizes.includes(variant.size)) sizes.push(variant.size);
    const sizeOptions = sizes.map(size => `<option value="${escapeHtml(size)}" ${variant.size === size ? 'selected' : ''}>${escapeHtml(size)}</option>`).join('');
    return `<input type="hidden" name="id" value="${escapeHtml(variant.id || '')}"><div class="form-grid">
      <label class="field full">Product<select name="product_id" required>${productOptions}</select></label>
      <label class="field">Color<input name="color" required maxlength="60" value="${escapeHtml(variant.color || '')}" placeholder="Burgundy"></label>
      <label class="field">Size<select name="size" required>${sizeOptions}</select></label>
      <label class="field">Stock quantity<input name="stock_quantity" type="number" min="0" max="1000000" step="1" required value="${escapeHtml(variant.stock_quantity ?? 0)}"></label>
      <label class="check-field"><input name="is_active" type="checkbox" ${variant.is_active !== false ? 'checked' : ''}> Variant is active and available for ordering</label>
    </div>`;
  }

  async function openVariantEditor(id = '') {
    if (!state.cache.inventoryProducts) {
      const { data, error } = await state.sb.from('products').select('id,name').order('sort_order');
      if (error) throw error;
      state.cache.inventoryProducts = data || [];
    }
    if (!state.cache.inventoryProducts.length) throw new Error('Create a Senioro product first, then add its sizes here.');
    const variant = (state.cache.variants || []).find(v => String(v.id) === String(id)) || {};
    openDialog(id ? 'Edit product variant' : 'Add product variant', 'SENIORO / INVENTORY', variantForm(variant), saveVariant);
  }

  async function saveVariant(form) {
    const fd = new FormData(form);
    const id = String(fd.get('id') || '');
    const productId = Number(fd.get('product_id'));
    const quantity = Number(fd.get('stock_quantity'));
    const color = String(fd.get('color') || '').trim();
    const size = String(fd.get('size') || '').trim();
    if (!Number.isSafeInteger(productId) || !state.cache.inventoryProducts?.some(p => Number(p.id) === productId)) throw new Error('Choose a valid product.');
    if (!color || !['M','L','XL','XXL'].includes(size)) throw new Error('Enter a color and choose M, L, XL or XXL.');
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1000000) throw new Error('Stock quantity must be a whole number between 0 and 1,000,000.');
    const payload = {
      product_id: productId,
      color,
      size,
      stock_quantity: quantity,
      is_active: fd.get('is_active') === 'on'
    };
    const result = id
      ? await state.sb.from('product_variants').update(payload).eq('id', Number(id))
      : await state.sb.from('product_variants').insert(payload);
    if (result.error) throw result.error;
    closeDialog();
    toast(id ? 'Inventory variant updated.' : 'Inventory variant created.');
    await renderInventory();
  }

  async function renderReviews() {
    const { data, error } = await state.sb.from('reviews').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) return showPageError(error, 'Could not load reviews.');
    state.cache.reviews = data || [];
    const rows = state.cache.reviews.map(r => `<tr><td><strong>${escapeHtml(r.reviewer_name)}</strong><div class="muted small">Product #${r.product_id}</div></td><td>${'★'.repeat(Number(r.rating))}</td><td style="white-space:normal;min-width:220px">${escapeHtml(r.body)}</td><td>${statusPill(r.status)}</td><td>${dateTime(r.created_at)}</td><td>${r.status === 'pending' ? `<div class="row-actions"><button class="btn btn-success btn-small" data-review-status="${r.id}" data-next-review="approved">Approve</button><button class="btn btn-danger btn-small" data-review-status="${r.id}" data-next-review="rejected">Reject</button></div>` : '—'}</td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Reviews', 'Moderate Senioro customer reviews. Supported review states are pending, approved and rejected.')}${tablePanel(searchToolbar('Search reviewer or review…'), ['Reviewer','Rating','Review','Status','Submitted','Actions'], rows, 'No reviews found.')}`;
  }

  async function changeReviewStatus(id, status) {
    if (!['pending','approved','rejected'].includes(status)) throw new Error('Unsupported review status.');
    const { error } = await state.sb.from('reviews').update({ status }).eq('id', id);
    if (error) throw error;
    toast(`Review ${status}.`); await renderReviews();
  }

  async function renderShipping() {
    const [{ data: gov, error: govError }, { data: areas, error: areaError }] = await Promise.all([
      state.sb.from('governorates').select('*').order('name_en'),
      state.sb.from('areas').select('*').order('governorate_id').order('name_en')
    ]);
    if (govError || areaError) return showPageError(govError || areaError, 'Could not load shipping locations.');
    state.cache.governorates = gov || [];
    state.cache.shippingAreas = areas || [];
    const gRows = state.cache.governorates.map(g => `<tr>
      <td><strong>${escapeHtml(g.name_en)}</strong><div class="muted small">${escapeHtml(g.name_ar)}</div><div class="muted small">#${g.id}</div></td>
      <td>${g.shipping_fee == null ? '—' : money(g.shipping_fee)}</td>
      <td>${escapeHtml(g.delivery_estimate || '—')}</td>
      <td>${statusPill(g.is_active ? 'active' : 'inactive')}</td>
      <td><button class="btn btn-ghost btn-small" data-edit-governorate="${g.id}">Edit</button></td>
    </tr>`).join('');
    const govMap = Object.fromEntries(state.cache.governorates.map(g => [g.id, g.name_en]));
    const aRows = state.cache.shippingAreas.map(a => `<tr>
      <td><strong>${escapeHtml(a.name_en || a.name_ar)}</strong><div class="muted small">${escapeHtml(a.name_ar)}</div><div class="muted small">#${a.id}</div></td>
      <td>${escapeHtml(govMap[a.governorate_id] || a.governorate_id)}</td>
      <td>${a.shipping_fee == null ? '—' : money(a.shipping_fee)}</td>
      <td>${escapeHtml(a.delivery_estimate || '—')}</td>
      <td>${statusPill(a.is_active ? 'active' : 'inactive')}</td>
      <td><button class="btn btn-ghost btn-small" data-edit-area="${a.id}">Edit</button></td>
    </tr>`).join('');
    $('#page-content').innerHTML = `
      ${pageIntro('Shipping', 'Manage delivery coverage, fees and estimated delivery times. Leave fees blank until confirmed.', '<button class="btn btn-primary" data-new-governorate>+ Add governorate</button>')}
      <section class="panel" style="margin-bottom:15px">
        <div class="panel-head"><h3>Governorates</h3><span class="pill blue">${state.cache.governorates.length} records</span></div>
        <div class="table-wrap"><table><thead><tr><th>Governorate</th><th>Default fee</th><th>Estimate</th><th>Status</th><th>Actions</th></tr></thead><tbody>${gRows || '<tr><td colspan="5" class="table-empty">No governorates.</td></tr>'}</tbody></table></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>Areas</h3><span class="pill blue">${state.cache.shippingAreas.length} records</span><button class="btn btn-primary btn-small" data-new-area ${state.cache.governorates.length ? '' : 'disabled'}>+ Add area</button></div>
        <div class="table-wrap"><table><thead><tr><th>Area</th><th>Governorate</th><th>Fee</th><th>Estimate</th><th>Status</th><th>Actions</th></tr></thead><tbody>${aRows || '<tr><td colspan="6" class="table-empty">No areas yet. Add the delivery areas confirmed by MJ.</td></tr>'}</tbody></table></div>
      </section>
      <div class="notice-inline" style="margin-top:15px">No delivery fees or areas have been assumed. Keep each location inactive until its coverage and charges are confirmed.</div>`;
  }

  function governorateForm(governorate = {}) {
    return `<input type="hidden" name="id" value="${escapeHtml(governorate.id || '')}"><div class="form-grid">
      <label class="field">Governorate name (English)<input name="name_en" required maxlength="120" value="${escapeHtml(governorate.name_en || '')}"></label>
      <label class="field">Governorate name (Arabic)<input name="name_ar" required maxlength="120" value="${escapeHtml(governorate.name_ar || '')}" dir="rtl"></label>
      <label class="field">Shipping fee (EGP)<input name="shipping_fee" type="number" min="0" step="0.01" value="${escapeHtml(governorate.shipping_fee ?? '')}" placeholder="Leave blank until confirmed"></label>
      <label class="field">Delivery estimate<input name="delivery_estimate" maxlength="100" value="${escapeHtml(governorate.delivery_estimate || '')}" placeholder="e.g. 2–4 business days"></label>
      <label class="check-field full"><input name="is_active" type="checkbox" ${governorate.is_active !== false ? 'checked' : ''}> Governorate is active for delivery</label>
    </div>`;
  }

  function areaForm(area = {}) {
    const options = (state.cache.governorates || []).map(g => `<option value="${g.id}" ${String(area.governorate_id) === String(g.id) ? 'selected' : ''}>${escapeHtml(g.name_en)} — ${escapeHtml(g.name_ar)}</option>`).join('');
    return `<input type="hidden" name="id" value="${escapeHtml(area.id || '')}"><div class="form-grid">
      <label class="field full">Governorate<select name="governorate_id" required><option value="">Choose governorate…</option>${options}</select></label>
      <label class="field">Area name (English)<input name="name_en" maxlength="120" value="${escapeHtml(area.name_en || '')}" placeholder="Optional"></label>
      <label class="field">Area name (Arabic)<input name="name_ar" required maxlength="120" value="${escapeHtml(area.name_ar || '')}" dir="rtl"></label>
      <label class="field">Shipping fee (EGP)<input name="shipping_fee" type="number" min="0" step="0.01" value="${escapeHtml(area.shipping_fee ?? '')}" placeholder="Leave blank to use governorate fee"></label>
      <label class="field">Delivery estimate<input name="delivery_estimate" maxlength="100" value="${escapeHtml(area.delivery_estimate || '')}" placeholder="Optional"></label>
      <label class="check-field full"><input name="is_active" type="checkbox" ${area.is_active !== false ? 'checked' : ''}> Area is active for delivery</label>
    </div>`;
  }

  function parseShippingFee(value, label) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    const fee = Number(raw);
    if (!Number.isFinite(fee) || fee < 0) throw new Error(label + ' must be a valid amount of zero or higher.');
    return fee;
  }

  async function openGovernorateEditor(id = '') {
    const item = (state.cache.governorates || []).find(g => String(g.id) === String(id)) || {};
    openDialog(id ? 'Edit governorate' : 'Add governorate', 'SENIORO / SHIPPING', governorateForm(item), saveGovernorate);
  }

  async function saveGovernorate(form) {
    const fd = new FormData(form);
    const id = String(fd.get('id') || '');
    const nameEn = String(fd.get('name_en') || '').trim();
    const nameAr = String(fd.get('name_ar') || '').trim();
    if (!nameEn || !nameAr) throw new Error('Enter both the English and Arabic governorate names.');
    const payload = {
      name_en: nameEn,
      name_ar: nameAr,
      shipping_fee: parseShippingFee(fd.get('shipping_fee'), 'Shipping fee'),
      delivery_estimate: String(fd.get('delivery_estimate') || '').trim() || null,
      is_active: fd.get('is_active') === 'on'
    };
    const result = id
      ? await state.sb.from('governorates').update(payload).eq('id', Number(id))
      : await state.sb.from('governorates').insert(payload);
    if (result.error) throw result.error;
    closeDialog();
    toast(id ? 'Governorate updated.' : 'Governorate added.');
    await renderShipping();
  }

  async function openAreaEditor(id = '') {
    const item = (state.cache.shippingAreas || []).find(a => String(a.id) === String(id)) || {};
    if (!(state.cache.governorates || []).length) throw new Error('Add or load a governorate first.');
    openDialog(id ? 'Edit delivery area' : 'Add delivery area', 'SENIORO / SHIPPING', areaForm(item), saveArea);
  }

  async function saveArea(form) {
    const fd = new FormData(form);
    const id = String(fd.get('id') || '');
    const governorateId = Number(fd.get('governorate_id'));
    const nameAr = String(fd.get('name_ar') || '').trim();
    const nameEn = String(fd.get('name_en') || '').trim();
    if (!Number.isSafeInteger(governorateId) || !(state.cache.governorates || []).some(g => Number(g.id) === governorateId)) throw new Error('Choose a valid governorate.');
    if (!nameAr) throw new Error('Enter the area name in Arabic.');
    const payload = {
      governorate_id: governorateId,
      name_ar: nameAr,
      name_en: nameEn || null,
      shipping_fee: parseShippingFee(fd.get('shipping_fee'), 'Shipping fee'),
      delivery_estimate: String(fd.get('delivery_estimate') || '').trim() || null,
      is_active: fd.get('is_active') === 'on'
    };
    const result = id
      ? await state.sb.from('areas').update(payload).eq('id', Number(id))
      : await state.sb.from('areas').insert(payload);
    if (result.error) throw result.error;
    closeDialog();
    toast(id ? 'Delivery area updated.' : 'Delivery area added.');
    await renderShipping();
  }

  async function renderActivity() {
    const { data, error } = await state.sb.from('mj_admin_activity').select('*').order('created_at', { ascending: false }).limit(300);
    if (error) return showPageError(error, 'Could not load the MJ activity log.');
    const rows = (data || []).map(a => `<tr><td>${dateTime(a.created_at)}</td><td><strong>${escapeHtml(a.action.replaceAll('_',' '))}</strong></td><td>${escapeHtml(a.entity_type)}</td><td class="code-cell">${escapeHtml(a.entity_id || '—')}</td><td style="white-space:normal;min-width:220px">${escapeHtml(JSON.stringify(a.details || {}))}</td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Activity log', 'Audit entries written by MJ payment approvals and other admin workflows.')}${tablePanel('', ['Time','Action','Entity','Entity ID','Details'], rows, 'No activity has been recorded yet.')}`;
  }

  async function renderSettings() {
    const [{ data: site, error: siteError }, { data: admin, error: adminError }] = await Promise.all([
      state.sb.from('site_settings').select('*').order('brand').order('key'),
      state.sb.from('admin_settings').select('*').order('brand').order('key')
    ]);
    if (siteError || adminError) return showPageError(siteError || adminError, 'Could not load settings.');
    const rows = (site || []).map(s => `<tr><td>${escapeHtml(s.brand)}</td><td><strong>${escapeHtml(s.key)}</strong></td><td style="white-space:normal;min-width:240px">${escapeHtml(JSON.stringify(s.value))}</td></tr>`).join('');
    const adminRows = (admin || []).map(s => `<tr><td>${escapeHtml(s.brand)}</td><td><strong>${escapeHtml(s.key)}</strong></td><td style="white-space:normal;min-width:240px">${escapeHtml(JSON.stringify(s.value))}</td><td>${dateTime(s.updated_at)}</td></tr>`).join('');
    $('#page-content').innerHTML = `${pageIntro('Shared settings', 'Brand-scoped settings already present in the database. This first version displays values without exposing app_secrets or environment_info.')}
      <div class="notice-inline">Secret values are deliberately not queried or displayed. Admin-user management is also not enabled in this initial build.</div>
      <section class="panel" style="margin-bottom:15px"><div class="panel-head"><h3>Site settings</h3></div><div class="table-wrap"><table><thead><tr><th>Brand</th><th>Key</th><th>Value</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="table-empty">No site settings.</td></tr>'}</tbody></table></div></section>
      <section class="panel"><div class="panel-head"><h3>Admin settings</h3></div><div class="table-wrap"><table><thead><tr><th>Brand</th><th>Key</th><th>Value</th><th>Updated</th></tr></thead><tbody>${adminRows || '<tr><td colspan="4" class="table-empty">No admin settings.</td></tr>'}</tbody></table></div></section>`;
  }

  async function renderCurrentSection() {
    const meta = SECTION_META[state.section] || SECTION_META.overview;
    $('#page-title').textContent = meta[0];
    $('#breadcrumb').textContent = meta[1];
    const renderers = {
      overview: renderOverview,
      events: renderEvents,
      media: renderMediaLibrary,
      'categories-mj': renderTicketCategories,
      bookings: renderBookings,
      payments: renderPayments,
      tickets: renderTickets,
      'payment-methods': renderPaymentMethods,
      products: renderProducts,
      'categories-sr': renderProductCategories,
      orders: renderOrders,
      inventory: renderInventory,
      reviews: renderReviews,
      shipping: renderShipping,
      activity: renderActivity,
      settings: renderSettings,
    };
    await (renderers[state.section] || renderOverview)();
  }

  function applyTableSearch(input) {
    const value = input.value.toLowerCase().trim();
    const table = input.closest('.table-panel')?.querySelector('tbody');
    if (!table) return;
    $('tr', table).forEach(row => row.classList.toggle('hidden', value && !row.textContent.toLowerCase().includes(value)));
  }

  function applyBookingsFilters() {
    const panel = $('[data-booking-status-filter]')?.closest('.table-panel');
    const table = panel?.querySelector('tbody');
    if (!table) return;
    const search = $('[data-table-search]', panel)?.value.toLowerCase().trim() || '';
    const status = $('[data-booking-status-filter]', panel)?.value || 'all';
    $('tr', table).forEach(row => {
      const matchesSearch = !search || row.textContent.toLowerCase().includes(search);
      const matchesStatus = status === 'all' || row.dataset.bookingStatus === status;
      row.classList.toggle('hidden', !(matchesSearch && matchesStatus));
    });
  }

  function openEventEditor(id = '') {
    const event = (state.cache.events || []).find(e => e.id === id) || {};
    openDialog(id ? 'Edit event' : 'Create event', 'MJ EVENTS / EVENT DETAILS', eventForm(event), saveEvent);
  }

  async function openCategoryEditor(id = '') {
    if (!state.cache.events?.length) {
      const { data, error } = await state.sb.from('mj_events').select('id,title').order('starts_at');
      if (error) throw error;
      state.cache.events = data || [];
    }
    if (!state.cache.categories) state.cache.categories = [];
    const category = (state.cache.categories || []).find(c => String(c.id) === String(id)) || {};
    openDialog(id ? 'Edit ticket category' : 'Create ticket category', 'MJ EVENTS / INVENTORY', categoryForm(category), saveCategory);
  }

  function openProductEditor(id = '') {
    const product = (state.cache.products || []).find(p => String(p.id) === String(id)) || {};
    openDialog(id ? 'Edit product' : 'Create product', 'SENIORO / PRODUCT DETAILS', productForm(product), saveProduct);
  }

  function openPaymentMethodEditor(code) {
    const method = (state.cache.paymentMethods || []).find(m => m.code === code);
    if (!method) return;
    openDialog(`Edit ${method.label}`, 'MJ EVENTS / PAYMENT DETAILS', paymentMethodForm(method), savePaymentMethod);
  }

  async function handleClick(event) {
    const target = event.target.closest('button');
    if (!target) return;
    try {
      if (target.dataset.section) return navigate(target.dataset.section);
      if (target.dataset.brand) return setBrand(target.dataset.brand);
      if (target.dataset.go) return navigate(target.dataset.go);
      if (target.hasAttribute('data-close-dialog')) return closeDialog();
      if (target.hasAttribute('data-new-event')) return openEventEditor();
      if (target.dataset.editEvent) return openEventEditor(target.dataset.editEvent);
      if (target.dataset.manageEventMedia) return openEventMediaManager(target.dataset.manageEventMedia);
      if (target.hasAttribute('data-back-media')) { state.selectedEventId = null; state.selectedMediaIds.clear(); return renderMediaLibrary(); }
      if (target.hasAttribute('data-select-all-event-media')) return toggleAllEventMediaSelection();
      if (target.hasAttribute('data-delete-selected-event-media')) return await deleteSelectedEventMedia(target);
      if (target.hasAttribute('data-publish-selected-event-media')) return await updateSelectedEventMedia(true);
      if (target.hasAttribute('data-hide-selected-event-media')) return await updateSelectedEventMedia(false);
      if (target.dataset.editEventMedia) return openEventMediaEditor(target.dataset.editEventMedia);
      if (target.dataset.toggleEventMedia) return toggleEventMedia(target.dataset.toggleEventMedia);
      if (target.dataset.setEventCover) return setEventCover(target.dataset.setEventCover);
      if (target.dataset.deleteEventMedia) return deleteEventMedia(target.dataset.deleteEventMedia);
      if (target.hasAttribute('data-publish-all-event-media')) return await publishAllHiddenEventMedia();
      if (target.dataset.eventCategories) { await renderTicketCategories(); return; }
      if (target.hasAttribute('data-new-category')) return openCategoryEditor();
      if (target.dataset.editCategory) return openCategoryEditor(target.dataset.editCategory);
      if (target.dataset.bookingDetail) return showBookingDetail(target.dataset.bookingDetail);
      if (target.dataset.deleteExpiredBooking) return await deleteExpiredBookings([target.dataset.deleteExpiredBooking], target);
      if (target.hasAttribute('data-delete-expired-bookings')) return await deleteExpiredBookings(null, target);
      if (target.dataset.issueTestTickets) return issueTestTickets(target.dataset.issueTestTickets);
      if (target.dataset.proof) return viewProof(target.dataset.proof);
      if (target.dataset.ticketQr) return showTicketQr(target.dataset.ticketQr);
      if (target.dataset.reviewPayment) return reviewPayment(target.dataset.reviewPayment, target.dataset.decision);
      if (target.hasAttribute('data-new-product')) return openProductEditor();
      if (target.dataset.editProduct) return openProductEditor(target.dataset.editProduct);
      if (target.hasAttribute('data-new-sr-category')) return openSrCategoryEditor();
      if (target.dataset.editSrCategory) return openSrCategoryEditor(target.dataset.editSrCategory);
      if (target.hasAttribute('data-new-governorate')) return openGovernorateEditor();
      if (target.dataset.editGovernorate) return openGovernorateEditor(target.dataset.editGovernorate);
      if (target.hasAttribute('data-new-area')) return openAreaEditor();
      if (target.dataset.editArea) return openAreaEditor(target.dataset.editArea);
      if (target.hasAttribute('data-new-variant')) return openVariantEditor();
      if (target.dataset.editVariant) return openVariantEditor(target.dataset.editVariant);
      if (target.dataset.orderStatus) return changeOrderStatus(target.dataset.orderStatus, target.dataset.nextStatus);
      if (target.dataset.reviewStatus) return changeReviewStatus(target.dataset.reviewStatus, target.dataset.nextReview);
    } catch (error) {
      console.error(error); toast(error.message || 'Action failed.', 'error');
    }
  }

  async function handleEditorSubmit(event) {
    event.preventDefault();
    if (!state.dialogSubmit) return closeDialog();
    const button = $('#editor-form button[type="submit"]');
    setBusy(button, true, 'Saving…');
    try {
      await state.dialogSubmit(event.currentTarget);
    } catch (error) {
      console.error(error); toast(error.message || 'Could not save changes.', 'error');
    } finally {
      setBusy(button, false);
    }
  }

  async function handleCheckinSubmit(event) {
    if (event.target.id !== 'checkin-form') return;
    event.preventDefault();
    const button = $('button[type="submit"]', event.target);
    setBusy(button, true, 'Validating…');
    try { await checkInTicket(event.target); }
    catch (error) { console.error(error); toast(error.message || 'Check-in failed.', 'error'); }
    finally { setBusy(button, false); }
  }

  async function init() {
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY || CFG.SUPABASE_ANON_KEY.includes('PASTE_')) {
      authError('Setup required: add your Supabase anon/publishable key in admin/config.js. Never use the service_role key.');
      return;
    }
    if (!window.supabase?.createClient) {
      authError('Supabase JS could not load. Check your internet connection and reload this page.');
      return;
    }
    state.sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    $('#login-form').addEventListener('submit', handleLogin);
    $('#mfa-form').addEventListener('submit', handleMfaVerify);
    $('#signout-btn').addEventListener('click', () => signOut().catch(error => toast(error.message, 'error')));
    $('#refresh-btn').addEventListener('click', () => renderCurrentSection().catch(error => showPageError(error, 'Refresh failed.')));
    document.addEventListener('click', handleClick);
    document.addEventListener('input', event => {
      if (event.target.matches('[data-table-search]')) {
        if (event.target.closest('.table-panel')?.querySelector('[data-booking-status-filter]')) applyBookingsFilters();
        else applyTableSearch(event.target);
      }
    });
    document.addEventListener('change', event => {
      handleMediaSelectionChange(event);
      if (event.target.matches('[data-booking-status-filter]')) applyBookingsFilters();
    });
    $('#editor-form').addEventListener('submit', handleEditorSubmit);
    document.addEventListener('submit', handleCheckinSubmit);
    document.addEventListener('submit', handleMediaFormSubmit);
    try { await restoreSession(); } catch (error) { console.warn(error); authError(error.message || 'Could not restore admin session. Sign in again.'); }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
