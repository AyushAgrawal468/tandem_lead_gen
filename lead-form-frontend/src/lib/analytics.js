// Handoff 2.7: first-touch UTM tags, Sentry, PostHog (same EU project as the backend forwarder) and
// Meta Pixel events. Keys come from the build env; blank = off, like the backend (local, demo).
const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY || "";
const POSTHOG_HOST = (import.meta.env.VITE_POSTHOG_HOST || "https://eu.i.posthog.com").replace(/\/$/, "");
const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN || "";
const FIRST_TOUCH_KEY = "tdm.first_touch"; // handoff "What the browser stores"
const PIXEL_ID = "1522341666207458";
const GA_ID = "G-XTYRTQY6R7"; // Google Analytics 4 (from the old landing page)
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

const prerender = () => new URLSearchParams(window.location.search).has("prerender");

/** The first visit's UTM tags, city, referrer and landing page; never overwritten. */
export function firstTouch() {
  try { return JSON.parse(localStorage.getItem(FIRST_TOUCH_KEY) || "null") || {}; } catch { return {}; }
}

function saveFirstTouch() {
  if (localStorage.getItem(FIRST_TOUCH_KEY)) return;
  const q = new URLSearchParams(window.location.search);
  const ft = { landing_path: window.location.pathname, referrer: document.referrer || null, city: q.get("city") };
  UTM.forEach((k) => { ft[k] = q.get(k); });
  localStorage.setItem(FIRST_TOUCH_KEY, JSON.stringify(ft));
}

// Person properties, kept from the first touch ($set_once)
const setOnce = () => Object.fromEntries(Object.entries(firstTouch()).filter(([, v]) => v).map(([k, v]) => [`first_${k}`, v]));

// cors: Sentry and PostHog serve CORS headers (fuller error reports); Facebook's fbevents.js doesn't, so it loads without
function loadScript(src, cors = true) {
  const s = document.createElement("script");
  s.src = src; s.async = true;
  if (cors) s.crossOrigin = "anonymous";
  document.head.appendChild(s);
}

// Which site sent an event: one PostHog project holds app, backend and web data, so web events are named
// "website_<env>_<event>" (website_prod_swiped, website_demo_swiped) and carry source/env properties too.
// Local dev sends nothing, and demo is off for now (see initAnalytics).
const ENV = (() => {
  if (typeof window === "undefined") return null;
  const h = window.location.hostname;
  return h === "tandem.it.com" || h === "www.tandem.it.com" ? "prod" : h.startsWith("demo.") ? "demo" : null;
})();
const PREFIX = ENV ? `website_${ENV}_` : "";

// PostHog's async snippet: a stub that queues calls until array.js loads, so no early event is lost
function loadPostHog() {
  if (window.posthog?.__SV) return;
  const ph = [];
  ph._i = [[POSTHOG_KEY, { api_host: POSTHOG_HOST, person_profiles: "identified_only", capture_pageview: false }, "posthog"]];
  ph.__SV = 1;
  for (const m of ["capture", "identify", "register", "reset", "setPersonProperties"]) ph[m] = (...a) => { ph.push([m, ...a]); };
  window.posthog = ph;
  loadScript(`${POSTHOG_HOST.replace(".i.posthog.com", "-assets.i.posthog.com")}/static/array.js`);
}

// GA4: page views, including in-app navigation (GA's enhanced measurement follows browser history changes)
function loadGA() {
  if (window.gtag) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); }; // gtag needs the arguments object, not an array
  window.gtag("js", new Date());
  window.gtag("config", GA_ID);
  loadScript(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`, false);
}

/** At boot, before rendering. Skipped in the prerender snapshot, so it never counts a visit or ships a script. */
export function initAnalytics() {
  if (typeof window === "undefined" || prerender()) return;
  try { saveFirstTouch(); } catch { /* storage blocked */ }
  if (SENTRY_DSN) {
    try {
      // Sentry's loader script: async, no bundle weight; the key is the DSN's public key
      window.sentryOnLoad = () => window.Sentry.init({ dsn: SENTRY_DSN, environment: window.location.hostname });
      // EU projects (ingest.de.sentry.io) serve their loader from js-de.sentry-cdn.com; the US one returns a no-op for them
      const dsn = new URL(SENTRY_DSN), cdn = dsn.hostname.includes(".de.") ? "js-de.sentry-cdn.com" : "js.sentry-cdn.com";
      loadScript(`https://${cdn}/${dsn.username}.min.js`);
    } catch { /* bad DSN: no Sentry */ }
  }
  // Production only for now (decided 29 Nov 2026: no demo data yet). To send demo too, change to: ENV
  if (ENV === "prod") loadGA(); // GA4 on every page, production only (not demo, localhost or the prerender)
  if (POSTHOG_KEY && ENV === "prod") {
    loadPostHog();
    window.posthog.register({ source: "website", env: ENV }); // on every web event, for filters and breakdowns
  }
  const q = new URLSearchParams(window.location.search), ua = navigator.userAgent;
  track("link_opened", {
    route: window.location.pathname, ...Object.fromEntries(UTM.map((k) => [k, q.get(k)]).filter(([, v]) => v)),
    city: q.get("city"), referrer: document.referrer || null,
    in_app_browser: /Instagram/i.test(ua) ? "instagram" : /FBAN|FBAV|FB_IAB/i.test(ua) ? "facebook" : "none",
    $set_once: setOnce(),
  });
  // Pages without a deck (FAQ, legal) still count a PageView, a few seconds in
  setTimeout(loadPixel, 4000);
}

/** Handoff "Performance": the Meta Pixel loads after the first card renders (the deck calls this). Once. */
export function loadPixel() {
  if (typeof window === "undefined" || window.fbq || prerender()) return;
  const n = window.fbq = function (...a) { n.callMethod ? n.callMethod(...a) : n.queue.push(a); };
  if (!window._fbq) window._fbq = n;
  n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
  loadScript("https://connect.facebook.net/en_US/fbevents.js", false);
  window.fbq("init", PIXEL_ID);
  window.fbq("track", "PageView");
}

// Meta Pixel (loaded site-wide from index.html): the three funnel events it needs
const PIXEL = { otp_verified: ["track", "CompleteRegistration"], waitlist_joined: ["track", "Lead"], install_cta_clicked: ["trackCustom", "InstallIntent"] };

/** One web event to PostHog, plus its Meta Pixel event if it has one. Never throws. */
export function track(event, props = {}) {
  try {
    if (PREFIX) window.posthog?.capture?.(PREFIX + event, props);
    if (PIXEL[event] && typeof window.fbq === "function") window.fbq(...PIXEL[event]);
  } catch { /* analytics must never break the page */ }
}

/** Right after OTP: join web events to the server events the backend sends under the same user_id. */
export function identify(userId) {
  try { if (userId) window.posthog?.identify?.(userId, {}, setOnce()); } catch { /* ignore */ }
}
