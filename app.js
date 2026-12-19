(() => {
  const publicConfig = window.ADMIN_CONFIG || {};
  const publicDb = window.supabase?.createClient && publicConfig.SUPABASE_URL && publicConfig.SUPABASE_ANON_KEY
    ? window.supabase.createClient(publicConfig.SUPABASE_URL, publicConfig.SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      })
    : null;

  const eventsGrid = document.getElementById("events-grid");
  const moreEventsButton = document.getElementById("show-more-events");
  if (eventsGrid && moreEventsButton) {
    const hiddenEventCards = eventsGrid.querySelectorAll(".event-card:nth-child(n+7)");
    if (!hiddenEventCards.length) {
      moreEventsButton.closest(".work-foot")?.remove();
    } else {
      moreEventsButton.addEventListener("click", () => {
        eventsGrid.classList.add("is-expanded");
        moreEventsButton.setAttribute("aria-expanded", "true");
        moreEventsButton.closest(".work-foot")?.classList.add("is-expanded");
        moreEventsButton.remove();
      });
    }
  }

  const menuButton = document.getElementById("menu-toggle");
  const nav = document.getElementById("main-nav");

  if (menuButton && nav) {
    const closeMenu = () => {
      menuButton.setAttribute("aria-expanded", "false");
      nav.classList.remove("is-open");
      document.body.classList.remove("menu-open");
    };
    menuButton.addEventListener("click", () => {
      const opening = menuButton.getAttribute("aria-expanded") !== "true";
      menuButton.setAttribute("aria-expanded", String(opening));
      nav.classList.toggle("is-open", opening);
      document.body.classList.toggle("menu-open", opening);
    });
    nav.querySelectorAll("a").forEach(link => link.addEventListener("click", closeMenu));
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeMenu();
    });
  }

  const year = document.getElementById("year");
  if (year) year.textContent = new Date().getFullYear();

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduceMotion && "IntersectionObserver" in window) {
    document.documentElement.classList.add("reveal-ready");
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    document.querySelectorAll(".service-card,.event-card,.stat,.intro-copy,.about-visual,.section-heading,.work-heading,.team-heading,.contact-inner").forEach(el => {
      el.classList.add("reveal");
      observer.observe(el);
    });
  }

  loadUpcomingEvents().catch(error => {
    console.warn("Upcoming events could not be loaded:", error);
    const grid = document.getElementById("upcoming-events");
    const section = document.getElementById("upcoming");
    if (grid) {
      grid.innerHTML = "";
      grid.removeAttribute("aria-busy");
    }
    if (section) section.hidden = true;
  });

  loadArchiveEvents().catch(error => {
    console.warn("Event archive could not be loaded:", error);
    const grid = document.getElementById("events-grid");
    // Keep the original homepage event cards visible if the database is temporarily unavailable.
  });

  const eventRoot = document.getElementById("event-detail");
  if (eventRoot) {
    const liveSlug = new URLSearchParams(window.location.search).get("slug");
    if (liveSlug) {
      eventRoot.innerHTML = renderEventPageSkeleton();
      renderLiveEventDetail(eventRoot, liveSlug).catch(error => {
        console.error("Live event could not be loaded:", error);
        renderEventUnavailable(eventRoot);
      });
    } else {
      renderEventDetail(eventRoot);
    }
  }


  // Keep already-open public pages in sync with edits made in the Admin dashboard.
  // The companion migration adds these tables to Supabase Realtime publication.
  if (publicDb?.channel && (document.getElementById("events-grid") || document.getElementById("upcoming-events") || eventRoot)) {
    let liveRefreshTimer = null;
    publicDb.channel("mj-public-content-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "mj_events" }, () => {
        window.clearTimeout(liveRefreshTimer);
        liveRefreshTimer = window.setTimeout(() => window.location.reload(), 500);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "mj_event_media" }, () => {
        window.clearTimeout(liveRefreshTimer);
        liveRefreshTimer = window.setTimeout(() => window.location.reload(), 500);
      })
      .subscribe();
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function formatEventDate(value, timeZone = "Africa/Cairo") {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "DATE TO BE ANNOUNCED";
    const options = {
      weekday: "short",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone
    };
    try {
      return new Intl.DateTimeFormat("en-EG", options).format(date);
    } catch (_) {
      return new Intl.DateTimeFormat("en-EG", { ...options, timeZone: "Africa/Cairo" }).format(date);
    }
  }

  function getEventPosterUrl(posterPath) {
    const value = String(posterPath || "").trim();
    if (!value) return "";
    if (/^https:\/\//i.test(value)) return value;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || value.includes("\\") || value.split("/").includes("..")) {
      return "";
    }
    return publicDb?.storage?.from("media").getPublicUrl(value).data?.publicUrl || "";
  }

  function getEventMediaUrl(item) {
    if (item?.external_url && /^https:\/\//i.test(item.external_url)) return item.external_url;
    if (!item?.storage_path || !publicDb) return "";
    return publicDb.storage.from("mj-event-media").getPublicUrl(item.storage_path).data?.publicUrl || "";
  }

  function renderUpcomingCard(event, index, cover = null) {
    const href = "/event.html?slug=" + encodeURIComponent(event.slug);
    const poster = getEventMediaUrl(cover) || getEventPosterUrl(event.poster_path);
    const location = [event.venue_name, event.city].filter(Boolean).join(" · ");
    const artist = event.artist_name ? `<p class="upcoming-artist">${escapeHtml(event.artist_name)}</p>` : "";
    const visual = poster
      ? `<img src="${escapeHtml(poster)}" alt="${escapeHtml(cover?.alt_text || event.title + " event cover")}" loading="lazy">`
      : `<div class="upcoming-poster-placeholder"><span>MJ EVENTS</span><strong>${escapeHtml(event.title)}</strong><small>THE NEXT BIG MOMENT</small></div>`;

    return `
      <article class="upcoming-card async-content">
        <a class="upcoming-card-link" href="${href}">
          <div class="upcoming-visual">
            ${visual}
            <span class="upcoming-badge">UPCOMING EVENT</span>
          </div>
          <div class="upcoming-card-content">
            <p class="upcoming-date">${escapeHtml(formatEventDate(event.starts_at, event.timezone || "Africa/Cairo"))}</p>
            <h3>${escapeHtml(event.title)}</h3>
            ${artist}
            <p class="upcoming-location">${escapeHtml(location || "Location to be announced")}</p>
            <span class="upcoming-cta">EXPLORE EVENT <b>↗</b></span>
          </div>
        </a>
      </article>`;
  }

  function revealAsyncContent(root) {
    if (!root) return;
    const items = root.matches?.(".async-content") ? [root] : Array.from(root.children);
    items.forEach(item => item.classList.add("async-content"));
    requestAnimationFrame(() => {
      requestAnimationFrame(() => items.forEach(item => item.classList.add("is-loaded")));
    });
  }

  function renderUpcomingSkeletons(count = 3) {
    return Array.from({ length: count }, () => `
      <article class="upcoming-card skeleton-card" aria-hidden="true">
        <div class="upcoming-visual skeleton-shape"></div>
        <div class="upcoming-card-content">
          <div class="skeleton-line skeleton-date"></div>
          <div class="skeleton-line skeleton-title"></div>
          <div class="skeleton-line skeleton-copy"></div>
          <div class="skeleton-line skeleton-cta"></div>
        </div>
      </article>`).join("");
  }

  function renderEventPageSkeleton() {
    return `
      <section class="event-hero event-skeleton-hero" aria-hidden="true">
        <div class="event-hero-content">
          <div class="skeleton-line skeleton-back"></div>
          <div class="skeleton-line skeleton-kicker"></div>
          <div class="skeleton-line skeleton-event-title"></div>
          <div class="skeleton-line skeleton-subtitle"></div>
        </div>
      </section>
      <section class="event-facts event-skeleton-facts" aria-hidden="true">
        <div><span class="skeleton-line skeleton-fact-label"></span><strong class="skeleton-line skeleton-fact-value"></strong></div>
        <div><span class="skeleton-line skeleton-fact-label"></span><strong class="skeleton-line skeleton-fact-value"></strong></div>
        <div><span class="skeleton-line skeleton-fact-label"></span><strong class="skeleton-line skeleton-fact-value"></strong></div>
      </section>
      <section class="event-story event-skeleton-story" aria-hidden="true">
        <div class="skeleton-line skeleton-kicker"></div>
        <div><div class="skeleton-line skeleton-story-title"></div><div class="skeleton-line skeleton-story-copy"></div><div class="skeleton-line skeleton-story-copy short"></div></div>
      </section>
      <section class="ticket-booking event-skeleton-tickets" aria-hidden="true">
        <div class="skeleton-line skeleton-story-title"></div>
        <div class="skeleton-ticket-grid"><div class="skeleton-ticket"></div><div class="skeleton-ticket"></div></div>
        <div class="skeleton-booking-form"><div class="skeleton-line skeleton-form-line"></div><div class="skeleton-line skeleton-form-line"></div><div class="skeleton-line skeleton-form-line"></div></div>
      </section>`;
  }

  async function loadUpcomingEvents() {
    const section = document.getElementById("upcoming");
    const grid = document.getElementById("upcoming-events");
    if (!section || !grid || !publicDb) return;

    grid.innerHTML = renderUpcomingSkeletons();
    section.hidden = false;
    grid.setAttribute("aria-busy", "true");

    const { data, error } = await publicDb
      .from("mj_events")
      .select("id,slug,title,artist_name,venue_name,city,starts_at,timezone,poster_path")
      .eq("status", "published")
      .gte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(3);

    if (error) throw error;
    const events = Array.isArray(data) ? data : [];
    const coverByEvent = new Map();
    if (events.length) {
      const { data: covers, error: coversError } = await publicDb
        .from("mj_event_media")
        .select("event_id,media_type,storage_path,external_url,alt_text,is_cover")
        .in("event_id", events.map(event => event.id))
        .eq("is_cover", true)
        .eq("is_published", true)
        .eq("media_type", "image");
      if (coversError) {
        console.warn("Upcoming event covers could not be loaded:", coversError);
      } else {
        (covers || []).forEach(cover => coverByEvent.set(cover.event_id, cover));
      }
    }
    grid.removeAttribute("aria-busy");
    if (!events.length) {
      grid.innerHTML = "";
      section.hidden = true;
      const navLink = document.getElementById("upcoming-nav-link");
      if (navLink) navLink.hidden = true;
      return;
    }

    grid.innerHTML = events.map((event, index) => renderUpcomingCard(event, index, coverByEvent.get(event.id))).join("");
    revealAsyncContent(grid);
    section.hidden = false;
    const navLink = document.getElementById("upcoming-nav-link");
    if (navLink) navLink.hidden = false;
  }


  function renderArchiveEventCard(event, cover) {
    const href = "/event.html?slug=" + encodeURIComponent(event.slug);
    const imageUrl = getEventMediaUrl(cover) || getEventPosterUrl(event.poster_path);
    const image = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(cover?.alt_text || event.title)}" loading="lazy">`
      : `<div class="upcoming-poster-placeholder"><span>MJ EVENTS</span><strong>${escapeHtml(event.title)}</strong><small>EVENT ARCHIVE</small></div>`;
    const label = [event.date_label || new Date(event.starts_at).getFullYear(), event.event_type || "EVENT"].filter(Boolean).join(" · ");
    return `
      <a class="event-card" href="${href}">
        ${image}
        <div class="event-overlay"></div>
        <div class="event-meta"><span>${escapeHtml(label)}</span></div>
        <div class="event-title"><h3>${escapeHtml(event.artist_name || event.title)}</h3></div>
      </a>`;
  }

  async function loadArchiveEvents() {
    const grid = document.getElementById("events-grid");
    if (!grid || !publicDb) return;
    const { data: events, error } = await publicDb
      .from("mj_events")
      .select("id,slug,title,artist_name,venue_name,city,starts_at,timezone,poster_path,event_type,date_label")
      .or(`status.eq.completed,and(status.eq.published,starts_at.lt.${new Date().toISOString()})`)
      .order("starts_at", { ascending: false });
    if (error) throw error;

    let media = [];
    if (events?.length) {
      const { data, error: mediaError } = await publicDb
        .from("mj_event_media")
        .select("id,event_id,media_type,storage_path,external_url,alt_text,caption,is_cover,sort_order")
        .in("event_id", events.map(item => item.id))
        .eq("is_published", true)
        .order("sort_order", { ascending: true });
      if (mediaError) throw mediaError;
      media = data || [];
    }

    const covers = new Map();
    media.filter(item => item.is_cover && item.media_type === "image").forEach(item => covers.set(item.event_id, item));
    // Keep the original seven homepage stories as a safe fallback if no
    // public archive records exist yet; do not replace them with an empty state.
    if (events?.length) {
      grid.innerHTML = events.map(event => renderArchiveEventCard(
        event,
        covers.get(event.id) || media.find(item => item.event_id === event.id && item.media_type === "image")
      )).join("");
    }

    const moreEventsButton = document.getElementById("show-more-events");
    if (moreEventsButton && (events?.length || 0) <= 6) {
      moreEventsButton.closest(".work-foot")?.remove();
    }
  }

  function renderEventUnavailable(root) {
    root.innerHTML = '<div class="event-not-found"><p class="section-kicker">EVENT UNAVAILABLE</p><h1>This event is not available right now.</h1><a class="text-link" href="/">Back to MJ Events <span>↗</span></a></div>';
  }


  function categoryAvailability(category) {
    const now = Date.now();
    const total = Number(category.quantity_total) || 0;
    const reserved = Number(category.quantity_reserved) || 0;
    const sold = Number(category.quantity_sold) || 0;
    const available = Math.max(0, total - reserved - sold);
    const startsAt = category.sales_start_at ? new Date(category.sales_start_at).getTime() : 0;
    const endsAt = category.sales_end_at ? new Date(category.sales_end_at).getTime() : Infinity;
    if (startsAt > now) return { available, sellable: false, message: "Sales open " + formatEventDate(category.sales_start_at) };
    if (endsAt <= now) return { available, sellable: false, message: "Sales ended" };
    if (available < 1) return { available, sellable: false, message: "Sold out" };
    return { available, sellable: true, message: available + " available" };
  }

  function formatPrice(value) {
    const amount = Number(value);
    return "EGP " + (Number.isFinite(amount) ? amount.toLocaleString("en-EG", { maximumFractionDigits: 2 }) : "—");
  }

  function renderTicketBookingSection(categories) {
    const sellable = categories.filter(category => categoryAvailability(category).sellable);
    const categoryCards = categories.length
      ? categories.map(category => {
          const availability = categoryAvailability(category);
          return `
            <article class="mj-ticket-card${availability.sellable ? "" : " is-unavailable"}">
              <div><p class="mj-ticket-label">TICKET CATEGORY</p><h3>${escapeHtml(category.name)}</h3>
                ${category.description ? `<p class="mj-ticket-description">${escapeHtml(category.description)}</p>` : ""}
              </div>
              <div class="mj-ticket-meta"><strong>${escapeHtml(formatPrice(category.price))}</strong><span>${escapeHtml(availability.message)}</span></div>
            </article>`;
        }).join("")
      : '<p class="mj-ticket-empty">Ticket categories will be announced soon.</p>';

    const categoryOptions = sellable.map(category => {
      const availability = categoryAvailability(category);
      return `<option value="${Number(category.id)}" data-price="${Number(category.price)}" data-max="${Math.min(10, availability.available)}">${escapeHtml(category.name)} — ${escapeHtml(formatPrice(category.price))}</option>`;
    }).join("");

    return `
      <section class="ticket-booking" id="tickets">
        <div class="ticket-booking-heading">
          <div><p class="section-kicker">TICKETS / RESERVATIONS</p><h2>BE PART OF<br><em>THE MOMENT.</em></h2></div>
          <p class="ticket-booking-intro">Choose your ticket category and reserve your place. Each reservation is held for 20 minutes while payment is arranged with the MJ Events team.</p>
        </div>
        <div class="mj-ticket-grid">${categoryCards}</div>
        ${sellable.length ? `
          <form class="mj-booking-form" id="mj-booking-form">
            <div class="mj-booking-form-heading"><span>01 / YOUR DETAILS</span><span>02 / TICKET SELECTION</span></div>
            <div class="mj-booking-fields">
              <label>Full name<input name="customer_name" autocomplete="name" minlength="2" maxlength="160" required placeholder="Your full name"></label>
              <label>Mobile number<input name="customer_phone" type="tel" autocomplete="tel" minlength="7" maxlength="32" required placeholder="+20 1X XXXX XXXX"></label>
              <label class="mj-field-wide">Email address <small>(optional)</small><input name="customer_email" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com"></label>
              <label>Ticket category<select name="ticket_category_id" required>${categoryOptions}</select></label>
              <label>Quantity<input name="quantity" type="number" inputmode="numeric" min="1" max="${Math.min(10, categoryAvailability(sellable[0]).available)}" value="1" required></label>
            </div>
            <div class="mj-booking-total"><span>ESTIMATED TOTAL</span><strong id="mj-booking-total">${escapeHtml(formatPrice(sellable[0].price))}</strong></div>
            <div class="mj-turnstile-wrap"><div id="mj-turnstile"></div><p>Protected by Cloudflare Turnstile.</p></div>
            <button class="contact-button mj-reserve-button" type="submit">RESERVE A TICKET</button>
            <p class="mj-booking-footnote">Reservations expire after 20 minutes if not completed. Payment channels are currently inactive, so do not transfer money until MJ Events confirms the payment instructions.</p>
            <div class="mj-booking-status" id="mj-booking-status" role="status" aria-live="polite"></div>
          </form>
        ` : '<div class="mj-booking-closed"><strong>Reservations are not open yet.</strong><span>Ticket sales have not started, or all available tickets are currently reserved or sold.</span></div>'}
      </section>`;
  }

  function loadTurnstileScript() {
    if (window.turnstile) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let script = document.querySelector('script[data-mj-turnstile]');
      if (!script) {
        script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.mjTurnstile = "true";
        document.head.appendChild(script);
      }
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener("error", () => reject(new Error("Security check could not be loaded.")), { once: true });
      if (window.turnstile) resolve();
    });
  }

  function initializeTicketBooking(root, event, categories) {
    const form = root.querySelector("#mj-booking-form");
    if (!form) return;

    const status = root.querySelector("#mj-booking-status");
    const submitButton = form.querySelector('button[type="submit"]');
    const categorySelect = form.elements.ticket_category_id;
    const quantityInput = form.elements.quantity;
    const totalDisplay = root.querySelector("#mj-booking-total");
    let turnstileWidget = null;
    let turnstileToken = "";
    let submitting = false;

    const selectedCategory = () => categories.find(category => Number(category.id) === Number(categorySelect.value));
    const updateSelection = () => {
      const option = categorySelect.selectedOptions[0];
      const max = Math.max(1, Number(option?.dataset.max) || 1);
      quantityInput.max = String(max);
      if (Number(quantityInput.value) > max) quantityInput.value = String(max);
      if (Number(quantityInput.value) < 1) quantityInput.value = "1";
      const price = Number(option?.dataset.price) || 0;
      totalDisplay.textContent = formatPrice(price * Number(quantityInput.value || 1));
    };
    categorySelect.addEventListener("change", updateSelection);
    quantityInput.addEventListener("input", updateSelection);
    updateSelection();

    loadTurnstileScript().then(() => {
      const sitekey = publicConfig.TURNSTILE_SITE_KEY;
      if (!sitekey || !window.turnstile) throw new Error("The booking security check is not configured.");
      turnstileWidget = window.turnstile.render(root.querySelector("#mj-turnstile"), {
        sitekey,
        action: "mj_booking",
        callback: token => { turnstileToken = token; },
        "expired-callback": () => { turnstileToken = ""; },
        "error-callback": () => { turnstileToken = ""; }
      });
    }).catch(error => {
      status.textContent = error.message || "The security check is unavailable. Please contact MJ Events.";
      status.classList.add("is-error");
      submitButton.disabled = true;
    });

    form.addEventListener("submit", async eventSubmit => {
      eventSubmit.preventDefault();
      if (submitting) return;
      if (!turnstileWidget || !turnstileToken) {
        status.textContent = "Complete the security check before reserving tickets.";
        status.classList.add("is-error");
        return;
      }

      const category = selectedCategory();
      const quantity = Number(quantityInput.value);
      const availability = category ? categoryAvailability(category) : { available: 0, sellable: false };
      if (!category || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10 || quantity > availability.available) {
        status.textContent = "Please choose an available ticket category and quantity.";
        status.classList.add("is-error");
        return;
      }

      const formData = new FormData(form);
      const idempotencyKey = crypto.randomUUID();
      submitting = true;
      submitButton.disabled = true;
      submitButton.textContent = "CREATING RESERVATION…";
      status.textContent = "";
      status.classList.remove("is-error", "is-success");

      try {
        const { data, error } = await publicDb.functions.invoke("mj-create-booking", {
          body: {
            event_id: event.id,
            customer_name: String(formData.get("customer_name") || "").trim(),
            customer_phone: String(formData.get("customer_phone") || "").trim(),
            customer_email: String(formData.get("customer_email") || "").trim(),
            items: [{ ticket_category_id: Number(category.id), quantity }],
            idempotency_key: idempotencyKey,
            turnstile_token: turnstileToken
          }
        });
        if (error) {
          let message = error.message || "The reservation could not be created.";
          try {
            const payload = await error.context?.json();
            if (payload?.error) message = payload.error;
          } catch (_) {}
          throw new Error(message);
        }
        const booking = data?.booking;
        if (!booking?.booking_code || !booking?.expires_at) throw new Error("The reservation response was incomplete. Please contact MJ Events.");
        const expiry = new Intl.DateTimeFormat("en-EG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Cairo" }).format(new Date(booking.expires_at));
        const message = encodeURIComponent("Hello MJ Events, I have a ticket reservation for " + event.title + ". Booking code: " + booking.booking_code + ". Please confirm payment instructions.");
        const contactUrl = "https://wa.me/201280097256?text=" + message;
        status.classList.add("is-success");
        status.innerHTML = `<strong>RESERVATION CREATED — ${escapeHtml(booking.booking_code)}</strong><span>Your ${quantity} ticket reservation is held until ${escapeHtml(expiry)} (Cairo time).</span><span>Payment methods are not active yet. Do not transfer money before MJ confirms the receiving details.</span><a href="${contactUrl}" target="_blank" rel="noopener noreferrer">CONTACT MJ EVENTS ON WHATSAPP ↗</a>`;
        form.querySelectorAll("input,select,button").forEach(control => { control.disabled = true; });
      } catch (error) {
        status.textContent = error.message || "Something went wrong. Please try again.";
        status.classList.add("is-error");
        if (window.turnstile && turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
        turnstileToken = "";
      } finally {
        submitting = false;
        if (!status.classList.contains("is-success")) {
          submitButton.disabled = false;
          submitButton.textContent = "RESERVE A TICKET";
        }
      }
    });
  }

  async function renderLiveEventDetail(root, slug) {
    if (!publicDb) {
      renderEventUnavailable(root);
      return;
    }

    const { data: event, error } = await publicDb
      .from("mj_events")
      .select("id,slug,title,artist_name,description,venue_name,city,starts_at,doors_open_at,timezone,poster_path,status,event_type,date_label")
      .eq("slug", slug)
      .in("status", ["published", "completed"])
      .maybeSingle();

    if (error) throw error;
    if (!event) {
      renderEventUnavailable(root);
      return;
    }

    const { data: eventMedia, error: mediaError } = await publicDb
      .from("mj_event_media")
      .select("id,event_id,media_type,storage_path,external_url,alt_text,caption,is_cover,sort_order")
      .eq("event_id", event.id)
      .eq("is_published", true)
      .order("sort_order", { ascending: true });
    if (mediaError) throw mediaError;

    let ticketCategories = [];
    if (event.status === "published") {
      const { data, error: categoryError } = await publicDb
        .from("mj_ticket_categories")
        .select("id,name,description,price,quantity_total,quantity_reserved,quantity_sold,sales_start_at,sales_end_at,sort_order")
        .eq("event_id", event.id)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("id", { ascending: true });
      if (categoryError) throw categoryError;
      ticketCategories = data || [];
    }

    const coverMedia = (eventMedia || []).find(item => item.is_cover && item.media_type === "image");
    const firstGalleryImage = (eventMedia || []).find(item => item.media_type === "image");
    const poster = getEventMediaUrl(coverMedia) || getEventMediaUrl(firstGalleryImage) || getEventPosterUrl(event.poster_path);
    const galleryMarkup = (eventMedia || []).map((item, index) => {
      const url = getEventMediaUrl(item);
      if (!url) return "";
      const caption = item.caption ? `<figcaption>${escapeHtml(item.caption)}</figcaption>` : "";
      if (item.media_type === "video") {
        return `<figure class="detail-photo detail-video"><video src="${escapeHtml(url)}" controls playsinline preload="metadata" aria-label="${escapeHtml(item.alt_text || event.title + " video " + (index + 1))}"></video>${caption}</figure>`;
      }
      return `<figure class="detail-photo"><img src="${escapeHtml(url)}" alt="${escapeHtml(item.alt_text || event.title + " event photo " + (index + 1))}" loading="lazy">${caption}</figure>`;
    }).join("");
    const gallerySection = galleryMarkup
      ? `<section class="event-gallery"><div class="event-gallery-heading"><div><p class="section-kicker">THE EXPERIENCE / IN FRAMES</p><h2>Moments that <em>stay.</em></h2></div><p>A closer look at the people, atmosphere and details that shaped the event.</p></div><div class="detail-gallery">${galleryMarkup}</div></section>`
      : "";
    const background = poster
      ? `linear-gradient(90deg,rgba(0,0,0,.84),rgba(0,0,0,.25)),linear-gradient(0deg,rgba(0,0,0,.88),transparent 80%),url("${escapeHtml(poster)}")`
      : "radial-gradient(circle at 75% 20%,rgba(229,9,20,.28),transparent 34%),linear-gradient(135deg,#1b1b1b,#080808 72%)";
    const venue = event.venue_name || "To be announced";
    const city = event.city || "Egypt";
    const date = event.date_label || formatEventDate(event.starts_at, event.timezone || "Africa/Cairo");
    const title = event.artist_name || event.title;
    const description = event.description || "More information about this event will be announced soon.";
    const message = encodeURIComponent("Hello MJ Events, I would like to know more about " + event.title + ".");
    const contactUrl = "https://wa.me/201280097256?text=" + message;

    document.title = event.title + " — MJ Events";
    root.innerHTML = `
      <section class="event-hero">
        ${poster ? `<img class="event-hero-bg" src="${escapeHtml(poster)}" alt="${escapeHtml(event.title)} event cover">` : `<div class="event-hero-bg" style="background-image:${background}"></div>`}
        <div class="event-hero-overlay"></div>
        <div class="event-hero-content">
          <a class="back-link" href="/#work">← BACK TO OUR EVENTS</a>
          <p class="section-kicker">${event.status === "completed" ? "EVENT ARCHIVE / MJ EVENTS" : "UPCOMING / MJ EVENTS"}</p>
          <h1>${escapeHtml(title)}</h1>
          <p class="event-subtitle">${escapeHtml(event.title)}</p>
        </div>
      </section>
      <section class="event-facts">
        <div><span>DATE</span><strong>${escapeHtml(date)}</strong></div>
        <div><span>VENUE</span><strong>${escapeHtml(venue)}</strong></div>
        <div><span>LOCATION</span><strong>${escapeHtml(city)}</strong></div>
      </section>
      <section class="event-story">
        <div class="section-kicker">THE STORY</div>
        <div><h2>${escapeHtml(event.event_type || "Made for the moment.")}</h2><p>${escapeHtml(description)}</p></div>
      </section>
      ${gallerySection}
      ${event.status === "published" ? renderTicketBookingSection(ticketCategories) : ""}
      ${event.status === "published" ? `<section class="event-next">
        <p>NEED MORE INFORMATION?</p>
        <a class="contact-button" href="${contactUrl}" target="_blank" rel="noopener noreferrer">ENQUIRE ABOUT THIS EVENT</a>
      </section>` : ""}`;
    revealAsyncContent(root);
    initializeTicketBooking(root, event, ticketCategories || []);
  }

  function renderEventDetail(root) {
    const events = {
      "hamaki-2021": {
        artist: "Mohamed Hamaki", title: "A night built around the music.", year: "2021",
        type: "Live concert", venue: "Golden Jewel Beach & Hotel", city: "Alexandria, Egypt",
        description: "A large-scale live concert bringing thousands together for a night of music, production and shared energy.",
        images: ["hamaki-21 -2.jpg","hamaki-21 3.jpg","hamaki-21 4.jpg","hamaki-21..jpg","hamaki-21.jpg"]
      },
      "tamer-ashour-2022": {
        artist: "Tamer Ashour", title: "An unforgettable live performance.", year: "2022",
        type: "Live concert", venue: "Golden Jewel Beach & Hotel", city: "Alexandria, Egypt",
        description: "A live experience shaped by a powerful performance, an engaged audience and a full concert atmosphere.",
        images: ["tamerashour-22 1.jpg","tamerashour-22 2.jpg","tamerashour-22 3.jpg","tamerashour-22 4.jpg","tamerashour-22 5.jpg","tamerashour-22 7.jpg"]
      },
      "ramy-reda-2023": {
        artist: "Ramy Gamal & Reda El Bahrawy", title: "Two artists. One big night.", year: "2023",
        type: "Live concert", venue: "Golden Jewel Beach & Hotel", city: "Alexandria, Egypt",
        description: "A major concert experience featuring two artists and a crowd of thousands.",
        images: ["redaxramygamal-23 2.jpg","reda-23 1.jpg","reda-23  3.jpg"]
      },
      "zaza-shehab-2024": {
        artist: "Ziad Zaza × Shehab El Sayed × LEG-CY", title: "A new wave took the stage.", year: "2024",
        type: "Live show", venue: "Antoniadis Gardens", city: "Alexandria, Egypt",
        description: "A high-energy live show bringing a new generation of artists to one stage in Alexandria.",
        images: ["zaza x shehab x legecy.jpg","zaza x shehab x legecy 2.jpg","zaza x shehab x legecy 3.jpg","zaza x shehab x legecy 4.jpg","zaza x shehab x legecy 5.jpg","zaza x shehab x legecy 6.jpg","zaza x shehab x legecy 7.jpg","zaza x shehab x legecy 8.jpg","zaza x shehab x legecy 9.jpg","zaza x shehab x legecy 10.jpg"]
      },
      "tamer-ashour-2024": {
        artist: "Tamer Ashour", title: "Back to the stage. Bigger than ever.", year: "2024",
        type: "Live concert", venue: "Antoniadis Gardens", city: "Alexandria, Egypt",
        description: "A large outdoor concert experience at one of Alexandria's landmark venues.",
        images: ["tamerashour-24 1.jpg","tamerashour-24 2.jpg","tamerashour-24 3.jpg","tamerashour-24 4.jpg","tamerashour-24 5.jpg"]
      },
      "ramy-gamal-2025": {
        artist: "Ramy Gamal", title: "A crowd united by the music.", year: "2025",
        type: "Live concert", venue: "Antoniadis Gardens", city: "Alexandria, Egypt",
        description: "A 2025 live concert produced for thousands of music fans in Alexandria.",
        images: ["ramygamal x felo -25.jpg"]
      },
      "first-mass-iftar-2025": {
  artist: "First Mass Iftar",
  year: "2025",
  type: "MASS GATHERING",
  venue: "Antoniadis Gardens",
  location: "Alexandria, Egypt",
  attendees: "25,000",
  description: "A landmark mass gathering in Alexandria, bringing thousands together for an unforgettable Ramadan experience, in the presence of the Governor of Alexandria.",
 images: [
  "iftar-2025-01.jpg",
  "iftar-2025-02.jpg",
  "iftar-2025-03.jpg"
]
},
    };

    const key = new URLSearchParams(window.location.search).get("event");
    const event = events[key];
    if (!event) {
      root.innerHTML = '<div class="event-not-found"><p class="section-kicker">EVENT NOT FOUND</p><h1>This story is not available yet.</h1><a class="text-link" href="/">Back to MJ Events <span>↗</span></a></div>';
      return;
    }

    document.title = event.artist + " — MJ Events";
    const images = event.images.map((file, index) => `<figure class="detail-photo"><img src="./public/images/${encodeURIComponent(file).replace(/%2F/g, "/")}" alt="${event.artist} event photo ${index + 1}" loading="lazy"></figure>`).join("");
    root.innerHTML = `
      <section class="event-hero">
        <div class="event-hero-bg" style="background-image:url('./public/images/${encodeURIComponent(event.images[0])}')"></div>
        <div class="event-hero-overlay"></div>
        <div class="event-hero-content">
          <a class="back-link" href="/#work">BACK TO OUR EVENTS</a>
          <p class="section-kicker">${event.year} / ${event.type.toUpperCase()}</p>
          <h1>${event.artist}</h1>
          <p class="event-subtitle">${event.title || event.type}</p>
        </div>
      </section>
      <section class="event-facts">
        <div><span>VENUE</span><strong>${event.venue}</strong></div>
        <div><span>LOCATION</span><strong>${event.city || event.location || "Alexandria, Egypt"}</strong></div>
        
        <div><span>YEAR</span><strong>${event.year}</strong></div>
      </section>
      <section class="event-story">
        <div class="section-kicker">THE STORY</div>
        <div><h2>Made for the moment.</h2><p>${event.description}</p></div>
      </section>
      <section class="event-gallery"><div class="event-gallery-heading"><div><p class="section-kicker">THE EXPERIENCE / IN FRAMES</p><h2>Moments that <em>stay.</em></h2></div><p>A closer look at the people, atmosphere and details that shaped the event.</p></div><div class="detail-gallery">${images}</div></section>
`;
  }
})();