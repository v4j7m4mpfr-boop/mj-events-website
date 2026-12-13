(() => {
  const publicConfig = window.ADMIN_CONFIG || {};
  const publicDb = window.supabase?.createClient && publicConfig.SUPABASE_URL && publicConfig.SUPABASE_ANON_KEY
    ? window.supabase.createClient(publicConfig.SUPABASE_URL, publicConfig.SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      })
    : null;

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

  loadUpcomingEvents().catch(error => console.warn("Upcoming events could not be loaded:", error));

  const eventRoot = document.getElementById("event-detail");
  if (eventRoot) {
    const liveSlug = new URLSearchParams(window.location.search).get("slug");
    if (liveSlug) {
      renderLiveEventDetail(eventRoot, liveSlug).catch(error => {
        console.error("Live event could not be loaded:", error);
        renderEventUnavailable(eventRoot);
      });
    } else {
      renderEventDetail(eventRoot);
    }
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

  function renderUpcomingCard(event, index) {
    const href = "/event.html?slug=" + encodeURIComponent(event.slug);
    const poster = getEventPosterUrl(event.poster_path);
    const location = [event.venue_name, event.city].filter(Boolean).join(" · ");
    const artist = event.artist_name ? `<p class="upcoming-artist">${escapeHtml(event.artist_name)}</p>` : "";
    const visual = poster
      ? `<img src="${escapeHtml(poster)}" alt="${escapeHtml(event.title)} event poster" loading="lazy">`
      : `<div class="upcoming-poster-placeholder"><span>MJ EVENTS</span><strong>${escapeHtml(event.title)}</strong><small>THE NEXT BIG MOMENT</small></div>`;

    return `
      <article class="upcoming-card">
        <a class="upcoming-card-link" href="${href}">
          <div class="upcoming-visual">
            ${visual}
            <span class="upcoming-number">${String(index + 1).padStart(2, "0")}</span>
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

  async function loadUpcomingEvents() {
    const section = document.getElementById("upcoming");
    const grid = document.getElementById("upcoming-events");
    if (!section || !grid || !publicDb) return;

    const { data, error } = await publicDb
      .from("mj_events")
      .select("id,slug,title,artist_name,venue_name,city,starts_at,timezone,poster_path")
      .eq("status", "published")
      .gte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(3);

    if (error) throw error;
    const events = Array.isArray(data) ? data : [];
    if (!events.length) {
      section.hidden = true;
      const navLink = document.getElementById("upcoming-nav-link");
      if (navLink) navLink.hidden = true;
      return;
    }

    grid.innerHTML = events.map(renderUpcomingCard).join("");
    section.hidden = false;
    const navLink = document.getElementById("upcoming-nav-link");
    if (navLink) navLink.hidden = false;
  }

  function renderEventUnavailable(root) {
    root.innerHTML = '<div class="event-not-found"><p class="section-kicker">EVENT UNAVAILABLE</p><h1>This event is not available right now.</h1><a class="text-link" href="/">Back to MJ Events <span>↗</span></a></div>';
  }

  async function renderLiveEventDetail(root, slug) {
    if (!publicDb) {
      renderEventUnavailable(root);
      return;
    }

    const { data: event, error } = await publicDb
      .from("mj_events")
      .select("slug,title,artist_name,description,venue_name,city,starts_at,doors_open_at,timezone,poster_path,status")
      .eq("slug", slug)
      .eq("status", "published")
      .maybeSingle();

    if (error) throw error;
    if (!event) {
      renderEventUnavailable(root);
      return;
    }

    const poster = getEventPosterUrl(event.poster_path);
    const background = poster
      ? `linear-gradient(90deg,rgba(0,0,0,.84),rgba(0,0,0,.25)),linear-gradient(0deg,rgba(0,0,0,.88),transparent 80%),url("${escapeHtml(poster)}")`
      : "radial-gradient(circle at 75% 20%,rgba(229,9,20,.28),transparent 34%),linear-gradient(135deg,#1b1b1b,#080808 72%)";
    const venue = event.venue_name || "To be announced";
    const city = event.city || "Egypt";
    const date = formatEventDate(event.starts_at, event.timezone || "Africa/Cairo");
    const title = event.artist_name || event.title;
    const description = event.description || "More information about this event will be announced soon.";
    const message = encodeURIComponent("Hello MJ Events, I would like to know more about " + event.title + ".");
    const contactUrl = "https://wa.me/201280097256?text=" + message;

    document.title = event.title + " — MJ Events";
    root.innerHTML = `
      <section class="event-hero">
        <div class="event-hero-bg" style="background-image:${background}"></div>
        <div class="event-hero-overlay"></div>
        <div class="event-hero-content">
          <a class="back-link" href="/#upcoming">← BACK TO UPCOMING EVENTS</a>
          <p class="section-kicker">UPCOMING / MJ EVENTS</p>
          <h1>${escapeHtml(title)}</h1>
          <p class="event-subtitle">${escapeHtml(event.title)}</p>
        </div>
      </section>
      <section class="event-facts">
        <div><span>DATE & TIME</span><strong>${escapeHtml(date)}</strong></div>
        <div><span>VENUE</span><strong>${escapeHtml(venue)}</strong></div>
        <div><span>LOCATION</span><strong>${escapeHtml(city)}</strong></div>
      </section>
      <section class="event-story">
        <div class="section-kicker">THE EVENT</div>
        <div><h2>Be part of<br><em>the moment.</em></h2><p>${escapeHtml(description)}</p></div>
      </section>
      <section class="event-next">
        <p>NEED MORE INFORMATION?</p>
        <h2>LET'S MAKE IT<br><em>HAPPEN.</em></h2>
        <a class="contact-button" href="${contactUrl}" target="_blank" rel="noopener noreferrer">ENQUIRE ABOUT THIS EVENT <span>↗</span></a>
      </section>`;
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
          <a class="back-link" href="/#work">← BACK TO SELECTED WORK</a>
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
      <section class="event-gallery"><div class="section-kicker">EVENT GALLERY</div><div class="detail-gallery">${images}</div></section>
    <section class="event-next">
  <p>HAVE A MOMENT IN MIND?</p>
  <h2>LET'S MAKE IT<br><em>HAPPEN.</em></h2>

  <a class="contact-button" href="https://wa.me/201280097256?text=Hello%20MJ%20Events!%20I%27m%20interested%20in%20your%20event%20services%20and%20would%20like%20to%20know%20more." target="_blank" rel="noopener noreferrer">
    CONTACT MJ EVENTS <span>↗</span>
  </a>

<div class="social-links">

  <!-- Instagram -->
  <a href="https://www.instagram.com/" target="_blank" class="social-icon" aria-label="Instagram">
    <svg viewBox="0 0 24 24" fill="none">
      <rect x="3.5" y="3.5" width="17" height="17" rx="5"/>
      <circle cx="12" cy="12" r="4"/>
      <circle cx="17.5" cy="6.8" r="1" fill="currentColor" stroke="none"/>
    </svg>
  </a>

  <!-- Facebook -->
  <a href="https://www.facebook.com/" target="_blank" class="social-icon" aria-label="Facebook">
    <svg viewBox="0 0 24 24" fill="currentColor">
      <path d="M13.5 21v-8h2.7l.4-3h-3.1V8.2c0-.9.3-1.5 1.6-1.5h1.6V4a17 17 0 0 0-2.4-.2c-2.5 0-4.2 1.5-4.2 4.3V10H7.5v3h2.6v8z"/>
    </svg>
  </a>

  <!-- TikTok -->
  <a href="https://www.tiktok.com/" target="_blank" class="social-icon" aria-label="TikTok">
    <svg viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.6 7.3a6.3 6.3 0 0 1-3.7-1.2v8.1a5.8 5.8 0 1 1-5.8-5.8c.4 0 .8 0 1.2.1v3a2.8 2.8 0 1 0 1.8 2.7V3h3a6.3 6.3 0 0 0 3.5 4.3z"/>
    </svg>
  </a>

</div>

</section>`;
  }
})();