/* ==========================================================================
   NAVIDAD — nieve suave, esferas colgantes y saludo de temporada.
   Se activa sola del 1 de diciembre al 6 de enero. No toca el contenido de la página:
   todo lo que agrega va al final del <body> y no usa etiquetas que el editor de Miri guarda.
   Prueba fuera de temporada: ?navidad=1  ·  Apagar: ?navidad=0
   ========================================================================== */
(() => {
  "use strict";

  const params = new URLSearchParams(location.search);
  const forced = params.get("navidad");
  const now = new Date();
  const month = now.getMonth();
  const day = now.getDate();
  const inSeason = month === 11 || (month === 0 && day <= 6);
  if (forced === "0" || (!inSeason && forced !== "1")) return;

  const root = document.documentElement;
  const body = document.body;
  if (!body) return;
  root.classList.add("xmas-on");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isMobile = () => window.matchMedia("(max-width: 860px)").matches;
  const isEditing = () => body.classList.contains("editing-mode");
  const page = body.dataset.page || "";

  const el = (tag, className, html) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html) node.innerHTML = html;
    return node;
  };

  /* ------------------------------------------------------------------------
     Nieve: copos en rosa, blanco y destellos dorados (se ven sobre fondos claros)
     ------------------------------------------------------------------------ */
  const startSnow = () => {
    if (reduceMotion) return;
    const canvas = el("canvas", "xmas-snow");
    canvas.setAttribute("aria-hidden", "true");
    body.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const makeSprite = (size, draw) => {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      draw(c.getContext("2d"), size);
      return c;
    };
    const softDot = (inner, outer) => makeSprite(32, (g, s) => {
      const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grad.addColorStop(0, inner);
      grad.addColorStop(0.45, inner);
      grad.addColorStop(1, outer);
      g.fillStyle = grad;
      g.fillRect(0, 0, s, s);
    });
    const sparkle = makeSprite(32, (g, s) => {
      const c = s / 2;
      const glow = g.createRadialGradient(c, c, 0, c, c, c);
      glow.addColorStop(0, "rgba(255, 236, 190, 0.9)");
      glow.addColorStop(0.35, "rgba(216, 178, 110, 0.35)");
      glow.addColorStop(1, "rgba(216, 178, 110, 0)");
      g.fillStyle = glow;
      g.fillRect(0, 0, s, s);
      g.fillStyle = "#e9c98a";
      g.beginPath();
      g.moveTo(c, 2); g.quadraticCurveTo(c + 2, c - 2, s - 2, c);
      g.quadraticCurveTo(c + 2, c + 2, c, s - 2);
      g.quadraticCurveTo(c - 2, c + 2, 2, c);
      g.quadraticCurveTo(c - 2, c - 2, c, 2);
      g.fill();
    });
    const sprites = [
      { img: softDot("rgba(255, 255, 255, 0.98)", "rgba(236, 160, 190, 0)"), weight: 0.42 },
      { img: softDot("rgba(232, 150, 182, 0.8)", "rgba(232, 150, 182, 0)"), weight: 0.4 },
      { img: sparkle, weight: 0.18, twinkle: true }
    ];
    const pickSprite = () => {
      let r = Math.random();
      for (const s of sprites) { if ((r -= s.weight) <= 0) return s; }
      return sprites[0];
    };

    let width = 0, height = 0, flakes = [];
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = isMobile() ? 26 : Math.min(70, Math.round((width * height) / 22000));
      while (flakes.length < target) flakes.push(newFlake(true));
      flakes.length = target;
    };
    const newFlake = (anywhere) => {
      const sprite = pickSprite();
      const size = sprite.twinkle ? 7 + Math.random() * 7 : 3 + Math.random() * 6;
      return {
        sprite,
        size,
        x: Math.random() * width,
        y: anywhere ? Math.random() * height : -20 - Math.random() * 60,
        speed: 0.35 + Math.random() * 0.75 + size * 0.03,
        sway: 0.4 + Math.random() * 1.1,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.55 + Math.random() * 0.4
      };
    };

    let last = performance.now();
    let running = true;
    let rafId = 0;
    const frame = (t) => {
      const dt = Math.min(48, t - last) / 16.67;
      last = t;
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.phase += 0.012 * dt;
        f.y += f.speed * dt;
        f.x += Math.sin(f.phase) * f.sway * 0.35 * dt;
        if (f.y > height + 20 || f.x < -30 || f.x > width + 30) { flakes[i] = newFlake(false); continue; }
        let a = f.alpha;
        if (f.sprite.twinkle) a *= 0.55 + 0.45 * Math.sin(f.phase * 3);
        ctx.globalAlpha = Math.max(0, a);
        const s = f.size * 2.4;
        ctx.drawImage(f.sprite.img, f.x - s / 2, f.y - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
      if (running) rafId = requestAnimationFrame(frame);
    };
    const play = () => {
      if (running || isEditing()) return;
      running = true;
      last = performance.now();
      rafId = requestAnimationFrame(frame);
    };
    const pause = () => { running = false; cancelAnimationFrame(rafId); };

    resize();
    let resizeTimer = 0;
    window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 150); });
    document.addEventListener("visibilitychange", () => (document.hidden ? pause() : play()));
    new MutationObserver(() => {
      if (isEditing()) { pause(); ctx.clearRect(0, 0, width, height); } else play();
    }).observe(body, { attributes: true, attributeFilter: ["class"] });
    rafId = requestAnimationFrame(frame);
    requestAnimationFrame(() => canvas.classList.add("is-on"));
  };

  /* ------------------------------------------------------------------------
     Esferas colgantes en la parte superior de la portada (solo escritorio)
     ------------------------------------------------------------------------ */
  const PALETTES = {
    gold:  ["#fbe7bd", "#d8b26e", "#9c7442"],
    rose:  ["#ffd3e2", "#e07ba0", "#a2456a"],
    blush: ["#ffffff", "#f6d5e0", "#d49aae"],
    berry: ["#f59cb8", "#b84467", "#6e2140"]
  };
  let ornamentId = 0;
  const ornamentSvg = (palette, shape) => {
    const [light, mid, dark] = PALETTES[palette];
    const id = `xo${++ornamentId}`;
    const body = shape === "drop"
      ? `<path d="M20 6 C30 18 36 26 36 34 A16 16 0 0 1 4 34 C4 26 10 18 20 6 Z" fill="url(#${id}g)"/>
         <path d="M7 33 Q20 40 33 33" fill="none" stroke="${PALETTES.gold[1]}" stroke-width="1.2" opacity=".85"/>`
      : `<circle cx="20" cy="30" r="17" fill="url(#${id}g)"/>
         <path d="M4.5 27 Q20 35 35.5 27" fill="none" stroke="${palette === "gold" ? "#fff4dc" : PALETTES.gold[1]}" stroke-width="1.3" opacity=".9"/>
         <path d="M5.5 33 Q20 41 34.5 33" fill="none" stroke="${palette === "gold" ? "#fff4dc" : PALETTES.gold[1]}" stroke-width=".8" stroke-dasharray="1.5 2.5" opacity=".8"/>`;
    return `<svg viewBox="0 0 40 50" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="${id}g" cx="35%" cy="38%" r="70%">
          <stop offset="0" stop-color="${light}"/>
          <stop offset=".55" stop-color="${mid}"/>
          <stop offset="1" stop-color="${dark}"/>
        </radialGradient>
      </defs>
      <rect x="15" y="9" width="10" height="6" rx="1.6" fill="#c9a160"/>
      <rect x="15" y="9" width="10" height="2" rx="1" fill="#f3dca8"/>
      <path d="M18 9 Q20 3 22 9" fill="none" stroke="#b8914f" stroke-width="1.2"/>
      ${body}
      <ellipse class="xmas-shine" cx="13.5" cy="24" rx="4" ry="6.5" fill="#fff" opacity=".55" transform="rotate(28 13.5 24)"/>
    </svg>`;
  };

  const buildOrnament = (o, i) => {
    const node = el("div", "xmas-ornament");
    node.style.left = o.px !== undefined ? `${Math.round(o.px - o.size / 2)}px` : `calc(${o.x}% - ${o.size / 2}px)`;
    node.style.setProperty("--len", `${o.len}px`);
    node.style.setProperty("--size", `${o.size}px`);
    node.style.setProperty("--tilt", `${(2 + Math.random() * 2.5).toFixed(2)}deg`);
    node.style.setProperty("--swing", `${(4.2 + Math.random() * 2.4).toFixed(2)}s`);
    node.style.setProperty("--delay", `${(-Math.random() * 4).toFixed(2)}s`);
    node.style.transitionDelay = `${0.25 + i * 0.12}s`;
    node.appendChild(el("div", "xmas-ornament-swing", ornamentSvg(o.color, o.shape)));
    return node;
  };

  // Páginas internas: las esferas van a los costados de la tarjeta del título, nunca encima
  const sideOrnaments = () => {
    const card = document.querySelector(".page-hero-content");
    if (!card) return [];
    const rect = card.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const sides = [
      { from: 0, to: rect.left, set: [["rose", "ball", 70, 34], ["gold", "ball", 132, 40]] },
      { from: rect.right, to: vw, set: [["berry", "ball", 112, 36], ["blush", "drop", 54, 28]] }
    ];
    const items = [];
    sides.forEach(side => {
      const gap = side.to - side.from;
      if (gap < 90) return;
      const count = gap >= 200 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const [color, shape, len, size] = side.set[k];
        items.push({ px: side.from + gap * (count === 1 ? 0.5 : (k === 0 ? 0.32 : 0.7)), len, size, color, shape });
      }
    });
    return items;
  };

  const addOrnaments = () => {
    const isHome = !!document.querySelector(".hero");
    if (!isHome && !document.querySelector(".page-hero")) return;
    const layer = el("div", "xmas-layer");
    layer.setAttribute("aria-hidden", "true");
    const wrap = el("div", isHome ? "xmas-ornaments" : "xmas-ornaments is-full");
    layer.appendChild(wrap);
    body.appendChild(layer);

    const render = (animate) => {
      if (isMobile()) { wrap.innerHTML = ""; return; }
      const items = isHome
        ? [
            { x: 3,  len: 34, size: 28, color: "gold",  shape: "ball" },
            { x: 21, len: 74, size: 38, color: "rose",  shape: "ball" },
            { x: 40, len: 24, size: 24, color: "blush", shape: "drop" },
            { x: 60, len: 92, size: 36, color: "gold",  shape: "ball" },
            { x: 80, len: 52, size: 30, color: "berry", shape: "ball" },
            { x: 97, len: 20, size: 24, color: "blush", shape: "ball" }
          ]
        : sideOrnaments();
      wrap.innerHTML = "";
      items.forEach((o, i) => wrap.appendChild(buildOrnament(o, i)));
      const show = () => wrap.querySelectorAll(".xmas-ornament").forEach(n => n.classList.add("is-on"));
      if (animate) requestAnimationFrame(() => requestAnimationFrame(show));
      else { wrap.querySelectorAll(".xmas-ornament").forEach(n => { n.style.transition = "none"; }); show(); }
    };
    render(true);
    if (!isHome) {
      let t = 0;
      window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => render(false), 200); });
    }
  };

  /* ------------------------------------------------------------------------
     Saludo de temporada (una vez por visita; se puede cerrar)
     ------------------------------------------------------------------------ */
  const DAY_MS = 86400000;
  const daysUntil = (m, d) => {
    const today = new Date(now.getFullYear(), month, day);
    let target = new Date(now.getFullYear(), m, d);
    if (target < today) target = new Date(now.getFullYear() + 1, m, d);
    return Math.round((target - today) / DAY_MS);
  };
  const greetingCopy = () => {
    if (month === 11 && day < 24) {
      const n = daysUntil(11, 25);
      return {
        kicker: "Temporada de fiestas",
        title: "Felices Fiestas",
        text: `${n === 1 ? "Falta 1 día" : `Faltan ${n} días`} para Navidad. Llegá a cada brindis con una mirada soñada.`
      };
    }
    if (month === 11 && day === 24) return { kicker: "Nochebuena", title: "Felices Fiestas", text: "Que esta noche brille tanto como tu mirada." };
    if (month === 11 && day === 25) return { kicker: "25 de diciembre", title: "¡Feliz Navidad!", text: "Gracias por elegirnos y por cada turno de este año." };
    if (month === 11 && day < 31) {
      const n = daysUntil(0, 1);
      return {
        kicker: "Cierre de año",
        title: "Felices Fiestas",
        text: `${n === 1 ? "Falta 1 día" : `Faltan ${n} días`} para Año Nuevo. Empezá el año con tu mirada lista.`
      };
    }
    if (month === 11 && day === 31) return { kicker: "31 de diciembre", title: "¡Feliz Año Nuevo!", text: "Brindamos por un año lleno de miradas hermosas." };
    return { kicker: "Nuevo año", title: "¡Feliz Año Nuevo!", text: "Gracias por acompañarnos. Te esperamos en este nuevo año." };
  };

  const GREETING_SEEN = "miri_xmas_greeting_seen";
  const GREETING_CLOSED = `miri_xmas_greeting_closed_${month === 0 ? now.getFullYear() - 1 : now.getFullYear()}`;
  const showGreeting = () => {
    try {
      if (forced !== "1" && (localStorage.getItem(GREETING_CLOSED) || sessionStorage.getItem(GREETING_SEEN))) return;
    } catch (e) {}
    const copy = greetingCopy();
    const card = el("aside", "xmas-greeting");
    card.setAttribute("role", "status");
    card.setAttribute("aria-label", copy.title);
    card.innerHTML = `
      <div class="xmas-greeting-icon" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <path class="xmas-star" d="M16 3 L18.6 12.2 L28 13 L20.6 18.8 L23.2 28 L16 22.6 L8.8 28 L11.4 18.8 L4 13 L13.4 12.2 Z" fill="#fff6e3" stroke="#fff" stroke-width=".8" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="xmas-greeting-copy">
        <div class="xmas-greeting-kicker"></div>
        <div class="xmas-greeting-title"></div>
        <div class="xmas-greeting-text"></div>
        ${page === "reservar" ? "" : '<a class="xmas-greeting-link" href="reservar.html">Reservar turno para las fiestas</a>'}
      </div>
      <button class="xmas-greeting-close" type="button" aria-label="Cerrar saludo">&times;</button>`;
    card.querySelector(".xmas-greeting-kicker").textContent = copy.kicker;
    card.querySelector(".xmas-greeting-title").textContent = copy.title;
    card.querySelector(".xmas-greeting-text").textContent = copy.text;
    body.appendChild(card);

    let hideTimer = 0;
    const hide = () => {
      clearTimeout(hideTimer);
      card.classList.remove("is-visible");
      setTimeout(() => card.remove(), 700);
    };
    card.querySelector(".xmas-greeting-close").addEventListener("click", () => {
      try { localStorage.setItem(GREETING_CLOSED, "1"); } catch (e) {}
      hide();
    });
    const scheduleHide = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 14000); };
    card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    card.addEventListener("mouseleave", scheduleHide);

    const reveal = () => {
      if (isEditing()) return;
      card.classList.add("is-visible");
      try { sessionStorage.setItem(GREETING_SEEN, "1"); } catch (e) {}
      scheduleHide();
    };
    // Aparece después de la pantalla de carga
    const waitReady = () => {
      if (root.classList.contains("is-ready")) setTimeout(reveal, 1800);
      else setTimeout(waitReady, 250);
    };
    waitReady();
  };

  startSnow();
  addOrnaments();
  showGreeting();
})();
