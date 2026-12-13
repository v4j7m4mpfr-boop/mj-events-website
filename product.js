/* SENIORO product, cart and secure checkout. Public key only; order creation is server-side. */
(() => {
  'use strict';

  const CFG = window.ADMIN_CONFIG || {};
  const TURNSTILE_SITE_KEY = '0x4AAAAAAGrFlFJF679-HoUf';
  const CART_KEY = 'senioroCart';
  const MAX_QUANTITY = 99;
  const $ = (selector) => document.querySelector(selector);

  const el = {
    name: $('#product-name'), description: $('#product-description'),
    colorLabel: $('#product-color-label'), colors: $('#color-options'),
    sizes: $('#size-options'), status: $('#product-status'), add: $('#add-to-cart'),
    cartTrigger: $('#cart-trigger'), drawer: $('#cart-drawer'), overlay: $('#cart-overlay'),
    closeCart: $('#cart-close'), cartItems: $('#cart-items'), cartEmpty: $('#cart-empty'),
    cartFooter: $('#cart-footer'), cartCount: $('#cart-count'), drawerCount: $('#drawer-count'),
    checkout: $('#checkout-btn'), dialog: $('#checkout-dialog'), form: $('#checkout-form'),
    checkoutClose: $('#checkout-close'), governorate: $('#checkout-governorate'),
    payment: $('#checkout-payment'), submit: $('#checkout-submit'),
    message: $('#checkout-message'), turnstile: $('#turnstile-widget')
  };

  let db = null;
  let product = null;
  let variants = [];
  let selectedColor = '';
  let selectedVariant = null;
  let cart = loadCart();
  let widgetId = null;
  let turnstileToken = '';

  if (window.supabase?.createClient && CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY) {
    db = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  }

  function loadCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      if (!Array.isArray(saved)) return [];
      return saved.filter(item =>
        item && Number.isSafeInteger(Number(item.variant_id)) && Number(item.variant_id) > 0 &&
        Number.isSafeInteger(Number(item.quantity)) && Number(item.quantity) > 0
      ).map(item => ({
        variant_id: Number(item.variant_id),
        name: String(item.name || 'Senioro product'),
        color: String(item.color || ''),
        size: String(item.size || ''),
        quantity: Math.min(MAX_QUANTITY, Number(item.quantity)),
        stock_quantity: Math.max(0, Number(item.stock_quantity || 0))
      }));
    } catch (error) {
      console.warn('Could not restore cart:', error);
      return [];
    }
  }

  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); }
    catch (error) { console.warn('Could not save cart:', error); }
  }

  function showStatus(message) {
    if (el.status) el.status.textContent = message;
  }

  function setSelectedVariant(variant) {
    selectedVariant = variant;
    el.sizes?.querySelectorAll('[data-variant-id]').forEach(button => {
      const active = Number(button.dataset.variantId) === Number(variant?.id);
      button.classList.toggle('selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function renderVariants() {
    if (!el.colors || !el.sizes) return;
    const colorList = [...new Set(variants.map(v => String(v.color || 'Default')))].sort();
    if (!colorList.includes(selectedColor)) selectedColor = colorList[0] || '';

    el.colors.replaceChildren();
    colorList.forEach(color => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'size-btn' + (color === selectedColor ? ' selected' : '');
      button.textContent = color;
      button.setAttribute('aria-pressed', String(color === selectedColor));
      button.addEventListener('click', () => {
        selectedColor = color;
        renderVariants();
      });
      el.colors.append(button);
    });
    if (el.colorLabel) el.colorLabel.textContent = 'COLOR — ' + (selectedColor.toUpperCase() || 'UNAVAILABLE');

    el.sizes.replaceChildren();
    const rows = variants.filter(v => String(v.color || 'Default') === selectedColor);
    const order = ['M', 'L', 'XL', 'XXL'];
    rows.sort((a, b) => order.indexOf(a.size) - order.indexOf(b.size));
    rows.forEach(variant => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'size-btn';
      button.textContent = variant.size;
      button.dataset.variantId = variant.id;
      button.disabled = Number(variant.stock_quantity) < 1;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => setSelectedVariant(variant));
      el.sizes.append(button);
    });

    if (el.add) el.add.disabled = !rows.some(v => Number(v.stock_quantity) > 0);
    setSelectedVariant(null);
    if (!variants.length) showStatus('This product is not available yet.');
    else if (!rows.some(v => Number(v.stock_quantity) > 0)) showStatus('No available sizes in this color.');
    else showStatus('Select a color and size to continue.');
  }

  async function loadProduct() {
    if (!db) {
      showStatus('The store could not connect. Please refresh the page.');
      if (el.add) el.add.disabled = true;
      return;
    }
    showStatus('Loading product availability…');
    const result = await db.from('products')
      .select('id,name,slug,description,is_published,sort_order,created_at')
      .eq('is_published', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(1);
    if (result.error) {
      console.error('Product load failed:', result.error);
      showStatus('Product information is temporarily unavailable.');
      if (el.add) el.add.disabled = true;
      return;
    }
    product = result.data?.[0] || null;
    if (!product) {
      showStatus('The collection is being prepared. Please check back soon.');
      if (el.add) el.add.disabled = true;
      return;
    }
    if (el.name) el.name.textContent = product.name;
    if (el.description) el.description.textContent = product.description || 'A piece from the SENIORO collection.';

    const variantResult = await db.from('product_variants')
      .select('id,product_id,color,size,stock_quantity,is_active')
      .eq('product_id', product.id)
      .eq('is_active', true);
    if (variantResult.error) {
      console.error('Variant load failed:', variantResult.error);
      showStatus('Product sizes are temporarily unavailable.');
      if (el.add) el.add.disabled = true;
      return;
    }
    variants = variantResult.data || [];
    renderVariants();
  }

  function updateCartCount() {
    const total = cart.reduce((sum, item) => sum + item.quantity, 0);
    if (el.cartCount) el.cartCount.textContent = total;
    if (el.drawerCount) el.drawerCount.textContent = total;
  }

  function createCartItem(item, index) {
    const wrapper = document.createElement('div');
    wrapper.className = 'cart-item';
    const visual = document.createElement('div');
    visual.className = 'cart-item-visual';
    const mark = document.createElement('span');
    mark.textContent = 'S.';
    visual.append(mark);

    const info = document.createElement('div');
    info.className = 'cart-item-info';
    const title = document.createElement('h3');
    title.textContent = item.name;
    const details = document.createElement('p');
    details.textContent = item.color.toUpperCase() + ' · SIZE ' + item.size;

    const bottom = document.createElement('div');
    bottom.className = 'cart-item-bottom';
    const controls = document.createElement('div');
    controls.className = 'cart-quantity';

    const decrease = document.createElement('button');
    decrease.type = 'button';
    decrease.textContent = '−';
    decrease.dataset.action = 'decrease';
    decrease.dataset.index = index;
    decrease.setAttribute('aria-label', 'Decrease quantity');

    const quantity = document.createElement('span');
    quantity.textContent = item.quantity;

    const increase = document.createElement('button');
    increase.type = 'button';
    increase.textContent = '+';
    increase.dataset.action = 'increase';
    increase.dataset.index = index;
    increase.setAttribute('aria-label', 'Increase quantity');

    controls.append(decrease, quantity, increase);
    bottom.append(controls);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'cart-remove';
    remove.textContent = 'REMOVE';
    remove.dataset.action = 'remove';
    remove.dataset.index = index;

    info.append(title, details, bottom, remove);
    wrapper.append(visual, info);
    return wrapper;
  }

  function renderCart() {
    if (!el.cartItems) return;
    el.cartItems.replaceChildren();
    const empty = cart.length === 0;
    el.cartEmpty?.classList.toggle('hidden', !empty);
    el.cartFooter?.classList.toggle('hidden', empty);
    cart.forEach((item, index) => el.cartItems.append(createCartItem(item, index)));
    updateCartCount();
  }

  function openCart() {
    el.drawer?.classList.add('active');
    el.overlay?.classList.add('active');
    document.body.style.overflow = 'hidden';
    el.cartTrigger?.setAttribute('aria-expanded', 'true');
    el.drawer?.setAttribute('aria-hidden', 'false');
    renderCart();
    el.closeCart?.focus();
  }

  function closeCart() {
    el.drawer?.classList.remove('active');
    el.overlay?.classList.remove('active');
    document.body.style.overflow = '';
    el.cartTrigger?.setAttribute('aria-expanded', 'false');
    el.drawer?.setAttribute('aria-hidden', 'true');
  }

  function addSelectedVariant() {
    if (!selectedVariant) return alert('Please select an available size first.');
    const existing = cart.find(item => item.variant_id === Number(selectedVariant.id));
    if (existing) {
      if (existing.quantity >= Math.min(MAX_QUANTITY, Number(selectedVariant.stock_quantity))) {
        return alert('The selected quantity is not available in stock.');
      }
      existing.quantity += 1;
    } else {
      cart.push({
        variant_id: Number(selectedVariant.id),
        name: product.name,
        color: String(selectedVariant.color || 'Default'),
        size: String(selectedVariant.size),
        quantity: 1,
        stock_quantity: Number(selectedVariant.stock_quantity)
      });
    }
    saveCart();
    renderCart();
    openCart();
  }

  async function waitForTurnstile() {
    for (let i = 0; i < 40; i += 1) {
      if (window.turnstile?.render) return true;
      await new Promise(resolve => window.setTimeout(resolve, 250));
    }
    return false;
  }

  async function loadCheckoutOptions() {
    const results = await Promise.all([
      db.from('governorates').select('*'),
      db.from('payment_methods').select('*')
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw results[1].error;

    const governors = (results[0].data || []).filter(row => row.is_active !== false);
    governors.sort((a, b) => String(a.name_en || '').localeCompare(String(b.name_en || '')));
    const methods = (results[1].data || []).filter(row => row.is_active !== false);

    el.governorate.replaceChildren(new Option('Choose governorate…', ''));
    governors.forEach(row => {
      const label = row.name_en || row.name_ar || ('Governorate ' + row.id);
      el.governorate.add(new Option(label, String(row.id)));
    });
    el.payment.replaceChildren(new Option('Choose payment method…', ''));
    methods.forEach(row => {
      const code = row.code || row.payment_method;
      if (code) el.payment.add(new Option(row.label || row.name || code, code));
    });

    if (!governors.length) throw new Error('Delivery locations are not configured yet.');
    if (!methods.length) throw new Error('No payment method is currently enabled.');
  }

  function renderTurnstile() {
    if (widgetId !== null) {
      window.turnstile.reset(widgetId);
      turnstileToken = '';
      return;
    }
    widgetId = window.turnstile.render(el.turnstile, {
      sitekey: TURNSTILE_SITE_KEY,
      action: 'checkout',
      theme: 'light',
      callback: token => { turnstileToken = token; },
      'expired-callback': () => { turnstileToken = ''; },
      'error-callback': () => { turnstileToken = ''; }
    });
  }

  async function openCheckout() {
    if (!cart.length) return alert('Your cart is empty.');
    if (!db) return alert('Checkout is temporarily unavailable. Please try again later.');
    el.message.textContent = '';
    el.form.reset();
    el.dialog.showModal();
    el.submit.disabled = true;
    try {
      await loadCheckoutOptions();
      const ready = await waitForTurnstile();
      if (!ready) throw new Error('Security verification could not load. Please refresh and try again.');
      renderTurnstile();
      el.submit.disabled = false;
    } catch (error) {
      console.error('Checkout setup failed:', error);
      el.message.textContent = error.message || 'Checkout is not ready yet.';
    }
  }

  async function submitOrder(event) {
    event.preventDefault();
    if (!cart.length) return;
    if (!turnstileToken) {
      el.message.textContent = 'Please complete the security verification first.';
      return;
    }

    const values = new FormData(el.form);
    const name = String(values.get('name') || '').trim();
    const phone = String(values.get('phone') || '').trim();
    const governorateId = Number(values.get('governorate_id'));
    const areaText = String(values.get('area_text') || '').trim();
    const address = String(values.get('address') || '').trim();
    const paymentMethod = String(values.get('payment_method') || '').trim();
    const honeypot = String(values.get('website') || '').trim();

    if (!name || !phone || !Number.isInteger(governorateId) || !areaText || !address || !paymentMethod) {
      el.message.textContent = 'Please complete all delivery and contact details.';
      return;
    }

    const idempotencyKey = (window.crypto?.randomUUID?.() || (Date.now() + '-' + Math.random()))
      .replaceAll('-', '').slice(0, 64);
    const payload = {
      name: name,
      phone: phone,
      governorate_id: governorateId,
      area_id: null,
      area_text: areaText,
      address: address,
      payment_method: paymentMethod,
      items: cart.map(item => ({ variant_id: item.variant_id, quantity: item.quantity })),
      idempotency_key: idempotencyKey,
      honeypot: honeypot,
      turnstile_token: turnstileToken
    };

    el.submit.disabled = true;
    el.submit.textContent = 'SUBMITTING ORDER…';
    el.message.textContent = '';
    try {
      const result = await db.functions.invoke('create-order', { body: payload });
      if (result.error) {
        let message = result.error.message || 'We could not submit the order.';
        try {
          const details = await result.error.context?.json();
          if (details?.message) message = details.message;
        } catch (_) { /* Keep the safe SDK message. */ }
        throw new Error(message);
      }
      if (!result.data?.ok) throw new Error(result.data?.message || 'We could not verify the order response.');

      const orderCode = result.data?.order?.order_code || 'received';
      cart = [];
      saveCart();
      renderCart();
      closeCart();
      el.message.textContent = 'Your order has been received. Reference: ' + orderCode + '.';
      el.form.classList.add('hidden');
      el.checkoutClose.textContent = 'CLOSE';
    } catch (error) {
      console.error('Order submission failed:', error);
      el.message.textContent = error.message || 'Something went wrong. Please try again.';
      if (widgetId !== null) window.turnstile.reset(widgetId);
      turnstileToken = '';
    } finally {
      el.submit.disabled = false;
      el.submit.textContent = 'PLACE ORDER';
    }
  }

  function resetCheckoutAfterClose() {
    if (widgetId !== null && window.turnstile) {
      window.turnstile.reset(widgetId);
      turnstileToken = '';
    }
    if (el.form.classList.contains('hidden')) {
      el.form.classList.remove('hidden');
      el.message.textContent = '';
      el.checkoutClose.textContent = '×';
    }
  }

  el.cartTrigger?.addEventListener('click', openCart);
  el.closeCart?.addEventListener('click', closeCart);
  el.overlay?.addEventListener('click', closeCart);
  el.add?.addEventListener('click', addSelectedVariant);
  el.checkout?.addEventListener('click', openCheckout);
  el.checkoutClose?.addEventListener('click', () => el.dialog.close());
  el.dialog?.addEventListener('close', resetCheckoutAfterClose);
  el.form?.addEventListener('submit', submitOrder);

  el.cartItems?.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const index = Number(button.dataset.index);
    if (!Number.isInteger(index) || !cart[index]) return;

    if (button.dataset.action === 'remove') cart.splice(index, 1);
    else if (button.dataset.action === 'increase') {
      if (cart[index].quantity >= Math.min(MAX_QUANTITY, cart[index].stock_quantity || MAX_QUANTITY)) {
        return alert('The selected quantity is not available in stock.');
      }
      cart[index].quantity += 1;
    } else if (button.dataset.action === 'decrease') {
      cart[index].quantity -= 1;
      if (cart[index].quantity <= 0) cart.splice(index, 1);
    }
    saveCart();
    renderCart();
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeCart();
  });

  if (el.drawer) el.drawer.setAttribute('aria-hidden', 'true');
  if (el.cartTrigger) el.cartTrigger.setAttribute('aria-expanded', 'false');
  renderCart();
  loadProduct().catch(error => {
    console.error('Store initialization failed:', error);
    showStatus('The store is temporarily unavailable.');
    if (el.add) el.add.disabled = true;
  });
})();
