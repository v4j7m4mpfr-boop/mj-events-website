// ============================================
// SENIORO — PRODUCT & CART SYSTEM
// Improved Frontend Version
// ============================================

"use strict";

// PRODUCT SETTINGS
const PRODUCT_NAME = "Classic Senior Tee";
const PRODUCT_COLOR = "Burgundy";
const PRODUCT_PRICE = 650; // Temporary price until Supabase connection
const PRODUCT_SIZES = ["M", "L", "XL", "XXL"];

const CART_KEY = "senioroCart";
const MAX_QUANTITY = 99;

let selectedSize = null;
let memoryCart = [];
let localStorageAvailable = true;
let storageWarningShown = false;

// ============================================
// ELEMENTS
// ============================================

const sizeButtons = document.querySelectorAll(".size-btn");
const addToCartButton = document.getElementById("add-to-cart");

const cartTrigger = document.getElementById("cart-trigger");
const cartDrawer = document.getElementById("cart-drawer");
const cartOverlay = document.getElementById("cart-overlay");
const cartClose = document.getElementById("cart-close");

const cartItems = document.getElementById("cart-items");
const cartEmpty = document.getElementById("cart-empty");
const cartFooter = document.getElementById("cart-footer");

const cartCount = document.getElementById("cart-count");
const drawerCount = document.getElementById("drawer-count");
const cartSubtotal = document.getElementById("cart-subtotal");

const checkoutButton = document.getElementById("checkout-btn");

// ============================================
// HELPERS
// ============================================

function formatPrice(amount) {
  return `${amount.toLocaleString("en-US")} EGP`;
}

function showStorageWarning() {
  if (storageWarningShown) return;

  storageWarningShown = true;

  alert(
    "Your cart is working temporarily, but browser storage is unavailable. Your cart may not remain after closing the page."
  );
}

// ============================================
// CART VALIDATION
// ============================================

function sanitizeCart(items) {
  if (!Array.isArray(items)) return [];

  const validItems = new Map();

  items.forEach((item) => {
    if (!item || typeof item !== "object") return;

    const size = String(item.size || "").trim();

    if (!PRODUCT_SIZES.includes(size)) return;

    const quantity = Number(item.quantity);

    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 1
    ) {
      return;
    }

    const key = `${PRODUCT_NAME}-${PRODUCT_COLOR}-${size}`;

    const existing = validItems.get(key);

    const newQuantity = Math.min(
      MAX_QUANTITY,
      (existing ? existing.quantity : 0) + quantity
    );

    validItems.set(key, {
      name: PRODUCT_NAME,
      size,
      color: PRODUCT_COLOR,
      quantity: newQuantity,
      price: PRODUCT_PRICE
    });
  });

  return Array.from(validItems.values());
}

// ============================================
// STORAGE
// ============================================

function getCart() {
  if (!localStorageAvailable) {
    return [...memoryCart];
  }

  try {
    const savedCart = localStorage.getItem(CART_KEY);

    if (!savedCart) return [];

    return sanitizeCart(JSON.parse(savedCart));

  } catch (error) {
    console.error("Could not read cart:", error);

    localStorageAvailable = false;

    showStorageWarning();

    return [...memoryCart];
  }
}

function saveCart(cart) {
  const safeCart = sanitizeCart(cart);

  memoryCart = safeCart;

  if (!localStorageAvailable) return;

  try {
    localStorage.setItem(
      CART_KEY,
      JSON.stringify(safeCart)
    );

  } catch (error) {
    console.error("Could not save cart:", error);

    localStorageAvailable = false;

    showStorageWarning();
  }
}

// ============================================
// OPEN CART
// ============================================

function openCart() {
  if (!cartDrawer || !cartOverlay) return;

  cartDrawer.classList.add("active");
  cartOverlay.classList.add("active");

  document.body.style.overflow = "hidden";

  cartTrigger?.setAttribute("aria-expanded", "true");
  cartDrawer.setAttribute("aria-hidden", "false");

  renderCart();

  cartClose?.focus();
}

// ============================================
// CLOSE CART
// ============================================

function closeCart() {
  if (!cartDrawer || !cartOverlay) return;

  cartDrawer.classList.remove("active");
  cartOverlay.classList.remove("active");

  document.body.style.overflow = "";

  cartTrigger?.setAttribute("aria-expanded", "false");
  cartDrawer.setAttribute("aria-hidden", "true");

  cartTrigger?.focus();
}

// CART EVENTS

cartTrigger?.addEventListener("click", openCart);
cartClose?.addEventListener("click", closeCart);
cartOverlay?.addEventListener("click", closeCart);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeCart();
  }
});

// ============================================
// SIZE SELECTION
// ============================================

sizeButtons.forEach((button) => {
  button.setAttribute("aria-pressed", "false");

  button.addEventListener("click", () => {
    const size = button.textContent.trim();

    if (!PRODUCT_SIZES.includes(size)) return;

    sizeButtons.forEach((btn) => {
      btn.classList.remove("selected");
      btn.setAttribute("aria-pressed", "false");
    });

    button.classList.add("selected");
    button.setAttribute("aria-pressed", "true");

    selectedSize = size;
  });
});

// ============================================
// ADD TO CART
// ============================================

addToCartButton?.addEventListener("click", () => {
  if (!selectedSize) {
    alert("Please select your size first.");
    return;
  }

  const cart = getCart();

  const existingItem = cart.find((item) => {
    return item.size === selectedSize;
  });

  if (existingItem) {
    if (existingItem.quantity >= MAX_QUANTITY) {
      alert("Maximum quantity reached.");
      return;
    }

    existingItem.quantity += 1;

  } else {
    cart.push({
      name: PRODUCT_NAME,
      size: selectedSize,
      color: PRODUCT_COLOR,
      quantity: 1,
      price: PRODUCT_PRICE
    });
  }

  saveCart(cart);

  renderCart();

  openCart();
});

// ============================================
// UPDATE CART COUNTER
// ============================================

function updateCartCount() {
  const cart = getCart();

  const totalQuantity = cart.reduce((sum, item) => {
    return sum + item.quantity;
  }, 0);

  if (cartCount) {
    cartCount.textContent = totalQuantity;
  }

  if (drawerCount) {
    drawerCount.textContent = totalQuantity;
  }
}

// ============================================
// CREATE CART ITEM ELEMENT
// No unsafe innerHTML
// ============================================

function createCartItem(item, index) {
  const itemElement = document.createElement("div");
  itemElement.className = "cart-item";

  // Product visual
  const visual = document.createElement("div");
  visual.className = "cart-item-visual";

  const visualLabel = document.createElement("span");
  visualLabel.textContent = "S.";

  visual.appendChild(visualLabel);

  // Product information
  const info = document.createElement("div");
  info.className = "cart-item-info";

  const title = document.createElement("h3");
  title.textContent = item.name;

  const details = document.createElement("p");
  details.textContent = `${item.color.toUpperCase()} · SIZE ${item.size}`;

  // Quantity controls
  const bottom = document.createElement("div");
  bottom.className = "cart-item-bottom";

  const quantityControls = document.createElement("div");
  quantityControls.className = "cart-quantity";

  const decreaseButton = document.createElement("button");
  decreaseButton.type = "button";
  decreaseButton.textContent = "−";
  decreaseButton.dataset.action = "decrease";
  decreaseButton.dataset.index = index;
  decreaseButton.setAttribute("aria-label", "Decrease quantity");

  const quantity = document.createElement("span");
  quantity.textContent = item.quantity;

  const increaseButton = document.createElement("button");
  increaseButton.type = "button";
  increaseButton.textContent = "+";
  increaseButton.dataset.action = "increase";
  increaseButton.dataset.index = index;
  increaseButton.setAttribute("aria-label", "Increase quantity");

  quantityControls.append(
    decreaseButton,
    quantity,
    increaseButton
  );

  const itemPrice = document.createElement("strong");

  itemPrice.textContent = formatPrice(
    item.price * item.quantity
  );

  bottom.append(quantityControls, itemPrice);

  // Remove button
  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "cart-remove";
  removeButton.textContent = "REMOVE";
  removeButton.dataset.action = "remove";
  removeButton.dataset.index = index;

  info.append(
    title,
    details,
    bottom,
    removeButton
  );

  itemElement.append(visual, info);

  return itemElement;
}

// ============================================
// DISPLAY CART
// ============================================

function renderCart() {
  if (!cartItems) return;

  const cart = getCart();

  cartItems.replaceChildren();

  const subtotal = cart.reduce((sum, item) => {
    return sum + item.price * item.quantity;
  }, 0);

  if (cartSubtotal) {
    cartSubtotal.textContent = formatPrice(subtotal);
  }

  const isEmpty = cart.length === 0;

  cartEmpty?.classList.toggle("hidden", !isEmpty);
  cartFooter?.classList.toggle("hidden", isEmpty);

  cart.forEach((item, index) => {
    const itemElement = createCartItem(item, index);

    cartItems.appendChild(itemElement);
  });

  updateCartCount();
}

// ============================================
// CART ITEM ACTIONS
// ============================================

cartItems?.addEventListener("click", (event) => {
  const target = event.target;

  if (!(target instanceof Element)) return;

  const button = target.closest("[data-action]");

  if (!button) return;

  const index = Number(button.dataset.index);
  const action = button.dataset.action;

  if (!Number.isInteger(index)) return;

  const cart = getCart();

  if (!cart[index]) return;

  if (action === "increase") {
    if (cart[index].quantity >= MAX_QUANTITY) {
      alert("Maximum quantity reached.");
      return;
    }

    cart[index].quantity += 1;
  }

  else if (action === "decrease") {
    cart[index].quantity -= 1;

    if (cart[index].quantity <= 0) {
      cart.splice(index, 1);
    }
  }

  else if (action === "remove") {
    cart.splice(index, 1);
  }

  else {
    return;
  }

  saveCart(cart);

  renderCart();
});

// ============================================
// CHECKOUT
// ============================================

checkoutButton?.addEventListener("click", () => {
  const cart = getCart();

  if (cart.length === 0) {
    alert("Your cart is empty.");
    return;
  }

  alert(
    "Checkout is not connected yet. Your cart is saved. Please stay tuned for the official checkout."
  );
});

// ============================================
// INITIALIZE
// ============================================

function initializeCart() {
  if (cartDrawer) {
    cartDrawer.setAttribute("aria-hidden", "true");
  }

  if (cartTrigger) {
    cartTrigger.setAttribute("aria-expanded", "false");
  }

  renderCart();
}

initializeCart();