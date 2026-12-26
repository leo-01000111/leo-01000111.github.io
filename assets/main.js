(function () {
  // year
  ["year", "y"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(new Date().getFullYear());
  });

  // smooth scroll (only real anchors like "#projects")
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = (a.getAttribute("href") || "").trim();
      if (id.length <= 1) return;
      const el = document.querySelector(id);
      if (!el) return;
      e.preventDefault();
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  // site root helper (supports hosting under subpaths if needed)
  function _siteRoot() {
    const meta = document.querySelector('meta[name="site-root"]');
    let root = meta ? meta.getAttribute("content") || "/" : "/";
    if (!root.startsWith("/")) root = `/${root}`;
    if (!root.endsWith("/")) root = `${root}/`;
    return root;
  }
  function _joinRoot(path) {
    return `${_siteRoot()}${(path || "").replace(/^\/+/, "")}`;
  }

  function _getLang() {
    const u = new URL(window.location.href);
    const qp = (u.searchParams.get("lang") || "").toLowerCase();
    if (qp === "fr") return "fr";
    const htmlLang = (document.documentElement.getAttribute("lang") || "").toLowerCase();
    if (htmlLang.startsWith("fr")) return "fr";
    return "en";
  }
  function _syncLangUI(lang) {
    document.documentElement.setAttribute("lang", lang);
    document.querySelectorAll(".lang a[data-lang]").forEach((a) => {
      if ((a.dataset.lang || "").toLowerCase() === lang) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
  }
  function _initAiBadge(lang) {
    if (lang !== "fr") return;
    const host = document.querySelector(".header-inner");
    if (!host || host.querySelector(".ai-badge")) return;
    const badge = document.createElement("div");
    badge.className = "ai-badge";
    badge.title = "Certaines traductions sont générées par IA et peuvent être imparfaites.";
    badge.setAttribute("role", "note");
    badge.setAttribute("aria-label", "Traduit par IA");
    badge.innerHTML =
      '<svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">' +
        '<path d="M6 0.5L7.35 4.65L11.5 6L7.35 7.35L6 11.5L4.65 7.35L0.5 6L4.65 4.65Z"/>' +
      "</svg>" +
      "Traduit par IA";
    // Language switch, not the theme toggle (its aria-label is localised: "Language" / "Langue")
    const langDiv = host.querySelector(".hp-lang:not([data-theme-toggle])");
    if (langDiv) langDiv.parentNode.insertBefore(badge, langDiv);
    else (host.querySelector(".header-tools") || host).appendChild(badge);
  }

  // Phones: burger button for the header (phone.css hides it above 640px)
  function _initMenu() {
    const root = document.documentElement;
    const nav = document.querySelector(".header-inner .hp-signarray");
    if (!nav) return;
    const extra = document.createElement("a");
    extra.className = "hp-sign hp-sign--direction hp-sign--sm nav-extra";
    extra.href = _joinRoot("korepetycje/");
    extra.lang = "pl";
    extra.textContent = "Korepetycje";
    nav.appendChild(extra);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-burger";
    btn.setAttribute("aria-label", "Menu");
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" aria-hidden="true">' +
        '<path class="bars" d="M3 5.5H21M3 12H21M3 18.5H21"/><path class="x" d="M5 5L19 19M19 5L5 19"/>' +
      "</svg>";
    nav.before(btn);   // before the links, so Tab goes from the button into the menu
    const set = (open) => {
      root.classList.toggle("menu-open", open);
      btn.setAttribute("aria-expanded", String(open));
    };
    set(false);
    btn.addEventListener("click", () => set(!root.classList.contains("menu-open")));
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".site-header") || e.target.closest(".hp-sign--direction")) set(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !root.classList.contains("menu-open")) return;
      set(false);
      btn.focus();
    });
  }

  // Cedric the shrimp: "talk to Cedric" launcher in the corner (it replaced the back-to-top
  // button) and the home-page Cedric. Stylesheet first, then scripts in order.
  function _initCedric() {
    const base = _siteRoot() + "assets/cedric/", v = "?v=20261225";
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = base + "cedric.css" + v;
    css.onload = css.onerror = function () {
      ["design.js", "cedric.js", "chat.js"].forEach(function (f) {
        const s = document.createElement("script");
        s.src = base + f + v;
        s.async = false;
        document.head.appendChild(s);
      });
    };
    document.head.appendChild(css);
  }

  const lang = _getLang();
  _syncLangUI(lang);
  // Fix home link to respect current language
  document.querySelectorAll("[data-ui='home']").forEach(function(a) {
    a.setAttribute("href", lang === "fr" ? (_siteRoot() + "fr/") : _siteRoot());
  });
  // Point "All projects" at the matching language's projects index
  document.querySelectorAll("[data-ui='allProjects']").forEach(function(a) {
    a.setAttribute("href", lang === "fr" ? (_siteRoot() + "fr/projects/") : (_siteRoot() + "projects/"));
  });
  _initAiBadge(lang);
  _initMenu();
  _initCedric();

  // "Curious?" demo buttons: load the demo's script on the first click only
  const DEMOS = {
    pendulum: { src: "/assets/pendulum.js?v=20261206", name: "PendulumDemo" },
    windtunnel: { src: "/assets/windtunnel.js?v=20261226", name: "WindTunnelDemo" },
    undercut: { src: "/assets/undercut.js?v=20261227", name: "UndercutDemo" },
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-demo]");
    const demo = b && DEMOS[b.dataset.demo];
    if (!demo) return;
    e.preventDefault();
    if (window[demo.name]) { window[demo.name].open(); return; }
    if (b.dataset.loading) return;
    b.dataset.loading = "1";
    const s = document.createElement("script");
    s.src = demo.src;
    s.onload = () => { delete b.dataset.loading; window[demo.name].open(); };
    s.onerror = () => { delete b.dataset.loading; };
    document.head.appendChild(s);
  });
})();
