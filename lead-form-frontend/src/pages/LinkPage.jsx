import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Helmet } from "react-helmet";
import { apiUrl } from "../lib/api";
import { call, AuthError } from "../lib/tandemApi";
import { SESSION_KEY, writeJson, loadSession, sessionFrom, rememberReferral, creditReferral, rememberInvite, clearInvite } from "../lib/session";
import { fromPublic, T, font, PRIMARY } from "../lib/card";
import { initialCity, matchCity } from "../lib/city";
import { isPhone } from "../lib/app";
import { loadPixel, track, identify } from "../lib/analytics";
import { shareLink, shareText, whatsappUrl } from "../lib/share";
import { EventCard } from "../components/deck/EventCard";
import { Description } from "../components/EventCard";
import { CITY_PAGES } from "../lib/faq";
import { useCityFeed } from "../lib/feed";
import { WeekendRail } from "./HomePage";
import { SwipeButtons } from "../components/deck/SwipeButtons";

// The handoff card fills its frame (poster flexes), so it needs a height here
function Card({ card, strip, fill }) {
  useEffect(() => { loadPixel(); }, []); // the Meta Pixel loads after the first card renders
  return <div style={{ height: fill ? "100%" : "min(520px, 62dvh)" }}><EventCard event={card} strip={strip} /></div>;
}
import SwipeDeck from "../components/SwipeDeck";
import PhoneSheet from "../components/PhoneSheet";
import SendSheet from "../components/SendSheet";
import { SiteHeader } from "../components/SiteChrome";
import { DesktopAppPrompt, OpenInBrowser, OpenTandemLink, MatchScreen } from "../components/AppPrompts";

const pill = (main) => ({
  display: "block", width: "100%", boxSizing: "border-box", textAlign: "center", textDecoration: "none", minHeight: "48px", padding: "14px",
  borderRadius: "999px", border: "none", fontFamily: font, fontWeight: 700, fontSize: "16px", cursor: "pointer",
  background: main ? T.high : T.surface2, color: main ? T.bg : T.high,
  ...(main ? PRIMARY : {}),
});
const textLink = { background: "none", border: "none", padding: "8px 0", color: T.green, fontFamily: font, fontSize: "14px", fontWeight: 700, cursor: "pointer" };

/** The old redirect pages' click log (keyless, rate-limited in nginx); never blocks the page. */
function logClick(mode, code, eventId) {
  const ua = navigator.userAgent;
  const platform = /iPhone|iPad|iPod/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : "unknown";
  const q = new URLSearchParams();
  if (code) q.set("referralCode", code);
  if (eventId) q.set("eventId", eventId);
  const path = mode === "referral" && !eventId ? `/api/referral/${encodeURIComponent(code)}`
    : /^\/e(vents)?\//.test(window.location.pathname) ? `/api/event-link/${encodeURIComponent(eventId)}`
    : `/api/links/click?${q}`;
  fetch(apiUrl(path), {
    method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
    body: JSON.stringify({ screenWidth: window.screen.width, lang: navigator.language, platform }),
  }).catch(() => { /* tracking never blocks the page */ });
}

function Avatar({ sender }) {
  const box = { width: "28px", height: "28px", borderRadius: "50%", flexShrink: 0, objectFit: "cover", background: T.surface2 };
  return sender.photo
    ? <img src={sender.photo} alt="" style={box} />
    : <span aria-hidden="true" style={{ ...box, background: "var(--white)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", fontWeight: 800, color: T.purple }}>{sender.firstName[0]}</span>;
}

// Violet strip with the sender's avatar (design screens 23 and 33)
const Strip = ({ sender, text }) => (
  <div style={{ display: "flex", alignItems: "center", gap: "10px", background: T.purple, color: "#fff", padding: "10px 14px", fontSize: "14px", fontWeight: 700 }}>
    <Avatar sender={sender} />{text}
  </div>
);

// J2-25/26/31: mint chip with a check, at the category badge's spot (below the friend strip when there is one)
const Chip = ({ text, low }) => (
  <span style={{ position: "absolute", top: low ? "62px" : "22px", left: "22px", zIndex: 3, height: "36px", display: "flex", alignItems: "center", gap: "6px",
    background: T.green, color: T.bg, borderRadius: "999px", padding: "0 14px", fontSize: "14px", fontWeight: 800 }}>
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L19 7" /></svg>{text}
  </span>
);

/**
 * Journey 2 (handoff 3.4): one page for /l/links (invite), /e/:eventId (event only) and /r (referral).
 * "I'm in" is the first action, always: no "Open in app" at the top, or the acceptance and the
 * referral credit would be lost. noindex comes from the route wrapper (3.3).
 */
// Analytics "link type" for Journey 2 events ("page": the event's own page, /events/...)
const LINK = { invite: "l", event: "e", referral: "r" };

// "delhi-ncr" → "Delhi Ncr", same as Spring's EventPageService.cityName (the page title must match the server's)
const cityLabel = (c) => String(c || "").split(/[-\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

// The event's page once it has ended: what's coming up in the city, each a link to its own page (crawlers follow them)
function ComingUp({ city }) {
  const feed = useCityFeed(city);
  return <div className="home" style={{ padding: 0, marginTop: "24px" }}><WeekendRail feed={feed} city={city} /></div>;
}

/** The event's own page (SEO): its text under the card, and a link on to the city. */
function EventAbout({ card, city }) {
  const where = [card.venue || card.area, cityLabel(city)].filter(Boolean).join(", ");
  const more = CITY_PAGES[city] ? `/${city}` : `/swipe?city=${encodeURIComponent(cityLabel(city))}`;
  return (
    <section style={{ maxWidth: "640px", margin: "8px 0 32px", color: T.mid, fontSize: "16px", lineHeight: 1.6 }}>
      <h2 style={{ color: T.high, fontSize: "22px", fontWeight: 700, margin: "0 0 8px" }}>About this plan</h2>
      {where && <p style={{ margin: "0 0 12px" }}>{where}</p>}
      {card.description && <Description text={card.description} />}
      {city && <p style={{ margin: "16px 0 0" }}><Link to={more} style={{ color: T.green, fontWeight: 700 }}>More things to do in {cityLabel(city)}</Link></p>}
    </section>
  );
}
const desk = typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;

export default function LinkPage() {
  const { pathname, search } = useLocation();
  const params = useParams();
  const navigate = useNavigate();
  const q = new URLSearchParams(search);
  const isPage = pathname.startsWith("/events/");
  const isE = pathname.startsWith("/e/") || isPage;
  // /events/{city}/{slug}-{id}: the id is the slug's last 24 hex characters
  const eventId = isPage ? params.slug?.match(/[0-9a-f]{24}$/)?.[0] : isE ? params.eventId : q.get("event-id");
  const code = pathname === "/r" ? q.get("ref") : q.get("referral-code");
  const mode = !eventId ? (code ? "referral" : "broken") : code && !isE ? "invite" : "event";
  const linkType = isPage ? "page" : LINK[mode];

  const [session, setSession] = useState(loadSession);
  const [data, setData] = useState(null);
  const [stage, setStage] = useState("loading"); // loading card accepted saved already own usedup notnow referral over broken
  const [city, setCity] = useState(initialCity);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [showPopup, setShowPopup] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [match, setMatch] = useState(null);

  const card = data?.event ? fromPublic(data.event) : null;
  const sender = data?.sender;
  const deckStage = ["notnow", "referral", "over", "broken"].includes(stage);

  const isAccepted = async (s) => {
    try { return (await call(`/events/web/accepted?eventId=${encodeURIComponent(eventId)}`, { token: s.token })).accepted; }
    catch { return false; }
  };

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return; // one click log and one invite_opened per visit
    opened.current = true;
    logClick(mode, code, eventId);
    rememberReferral(code);
    if (mode === "invite") rememberInvite(eventId, code); // answered here or later on the homepage (LP-08)
    track("invite_opened", { link: linkType, event_id: eventId });
    // Referral-only link on a phone: straight to the store (the click is logged with keepalive)
    if (mode === "referral" && isPhone()) { navigate(`/download${search}`, { replace: true }); return; }
    (async () => {
      let d = { event: null, sender: null };
      try {
        const lq = new URLSearchParams();
        if (eventId) lq.set("eventId", eventId);
        if (code) lq.set("code", code);
        d = await call(`/events/public/link?${lq}`);
      } catch { /* shown as a broken link */ }
      setData(d);
      setCity(matchCity(d.city) || initialCity());
      const s = loadSession();
      if (mode === "referral") return setStage(d.sender ? "referral" : "broken");
      if (!d.event || (mode === "invite" && !d.sender)) return setStage("broken");
      if (d.eventOver) return setStage("over");
      if (mode === "invite" && s?.referralCode === code) return setStage("own");
      if (s && await isAccepted(s)) return setStage("already");
      setStage("card");
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const getApp = (from) => {
    track("install_cta_clicked", { type: from, platform: isPhone() ? "phone" : "desktop" });
    if (isPhone()) navigate(`/download${search}`);
    else { setShowPopup(true); track("app_prompt_shown", { type: "desktop_qr", from }); }
  };

  // Save "I'm in" with the invite (the server skips the 35 count under the 1.5 fraud rules), then
  // the referral credit (pending until onboarding). The sender's push is sent by the server.
  const accept = async (s) => {
    setBusy(true); setError("");
    try {
      const body = { eventId, action: "RIGHT", ...(mode === "invite" ? { inviteRef: { referralCode: code, eventId } } : {}) };
      const r = await call("/events/web/saveAction", { token: s.token, method: "POST", body });
      if (r.limitReached && r.remainingSwipes <= 0 && !(await isAccepted(s))) {
        setStage("usedup"); track("app_prompt_shown", { type: "event_swipes_used_up" });
        return;
      }
      clearInvite();
      if (await creditReferral(s)) track("referral_credited", { link: linkType, event_id: eventId });
      track("invite_accepted", { link: linkType, event_id: eventId });
      if (r.match) { setMatch(r.match); track("match_shown", { event_id: eventId }); }
      setStage(mode === "invite" ? "accepted" : "saved");
    } catch (err) {
      if (err instanceof AuthError) { writeJson(SESSION_KEY, null); setSession(null); setPhoneOpen(true); }
      else setError("Couldn't save that. Try again.");
    } finally { setBusy(false); }
  };

  const imIn = () => (session ? accept(session) : setPhoneOpen(true));
  const notNow = () => { setPhoneOpen(false); setStage("notnow"); track("otp_skipped", { trigger: "invite" }); };

  const onVerified = async (d, masked) => {
    const s = sessionFrom(d, masked);
    writeJson(SESSION_KEY, s); setSession(s); setPhoneOpen(false);
    identify(s.userId);
    track("otp_verified", { trigger: "invite" });
    if (mode === "invite" && s.referralCode === code) return setStage("own");
    if (await isAccepted(s)) return setStage("already");
    accept(s);
  };

  // Desktop: arrow keys on the card
  useEffect(() => {
    if (stage !== "card" || phoneOpen) return;
    const onKey = (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); imIn(); }
      if (e.key === "ArrowLeft") { e.preventDefault(); notNow(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const copyOwn = async () => {
    try { await navigator.clipboard.writeText(shareLink(eventId, code)); setNote("Link copied."); } catch { setNote("Couldn't copy the link."); }
  };

  // Heading size per state, from the J2 boards: display 800 (wide 118) for the main states, 700 (wide 112) for the soft ones
  const H = (size, w = 800) => ({ fontSize: `${size}px`, fontWeight: w, margin: "12px 0 6px", overflowWrap: "break-word",
    ...(w === 800 ? { lineHeight: 1, fontStretch: "118%", letterSpacing: "-0.02em" } : { lineHeight: 1.18, fontStretch: "112%" }) });
  const body = { color: T.mid, fontSize: "16px", lineHeight: 1.5, margin: "0 0 16px" };
  // Same as Spring's EventPageService.pageTitle
  const named = !data?.city || card?.fullTitle.toLowerCase().includes(cityLabel(data.city).toLowerCase());
  const title = isPage && card ? `${card.fullTitle}${named ? "" : ` in ${cityLabel(data.city)}`} | Tandem`
    : mode === "invite" && sender && card ? `${sender.firstName} wants to go to ${card.title} | Tandem`
    : mode === "referral" && sender ? `${sender.firstName} invited you to Tandem` : card ? `${card.title} | Tandem` : "Tandem";

  return (
    <div className="aurora" style={{ minHeight: "100dvh", background: T.bg, color: T.high, fontFamily: font }}>
      {/* The event page keeps Spring's title until the event loads (Google reads it either way) */}
      {(!isPage || card) && <Helmet><title>{title}</title></Helmet>}
      <main style={{ maxWidth: desk && stage === "card" ? "1064px" : "420px", margin: "0 auto", padding: "0 16px calc(24px + env(safe-area-inset-bottom))" }}>
        <SiteHeader {...(deckStage ? { city, onCity: setCity } : {})} />

        {stage === "loading" && (
          <div aria-busy="true" style={{ marginTop: "24px", background: T.surface1, borderRadius: "16px", height: "480px" }} />
        )}

        {stage === "card" && card && (
          <>
            {/* J2-23 / J2-29: one screen, heading, the card (friend strip inside it), the two round buttons */}
            <div className="j2-screen">
              {mode === "invite"
                ? <><h1 style={H(desk ? 52 : 34)}>{sender.firstName} is in for this</h1><p style={{ ...body, ...(desk && { fontSize: "18px" }) }}>{[card.title, card.day, card.price].filter(Boolean).join(" · ")}</p></>
                : <><h1 style={H(desk ? 46 : 30)}>{card.title}</h1><p style={{ ...body, ...(desk && { fontSize: "18px" }) }}>{[card.day, card.price].filter(Boolean).join(" · ")}</p></>}
              <div className="j2-card"><Card card={card} strip={mode === "invite" ? sender.firstName : undefined} fill /></div>
              {/* Handoff audit #6: the invite uses the round buttons without Never (two answers). The white pill is only for leaving to the app. */}
              <SwipeButtons hideNever disabled={busy} desk={desk} onLeft={notNow} onRight={imIn} />
            </div>
            {isPage && <EventAbout card={card} city={data.city} />}
          </>
        )}

        {(stage === "accepted" || stage === "saved" || stage === "already") && card && (
          <>
            <h1 style={H(stage === "saved" ? 28 : stage === "accepted" ? 30 : 34)}>
              {stage === "accepted" ? `You're in for ${card.title}` : stage === "saved" ? `Saved: ${card.title}` : "You're already in"}
            </h1>
            <p style={body}>
              {stage === "accepted" ? `${sender.firstName} will see it in Tandem.`
                : stage === "saved" ? "Get the app and allow contacts to see which friends want to go."
                : `${sender ? sender.firstName : "Your friend"} can see it in Tandem. Plan the rest in the app.`}
            </p>
            {/* J2-25 / J2-26 / J2-31: the card (friend strip on an invite), the chip, the app ask, then text links */}
            <div className="has-chip" style={{ position: "relative" }}>
              <Chip text={stage === "saved" ? "Saved" : "You're in"} low={stage !== "saved" && !!sender} />
              <Card card={card} strip={stage !== "saved" && sender ? sender.firstName : undefined} />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "16px" }}>
              <button onClick={() => getApp(stage)} style={pill(true)}>
                {stage === "saved" || !sender ? "Get Tandem free" : `Plan it with ${sender.firstName} in Tandem`}
              </button>
              {stage !== "already" && (
                <p style={{ color: T.low, fontSize: "12px", lineHeight: 1.5, textAlign: "center", margin: "2px 0 0" }}>
                  {stage === "saved" ? "Sign in with the same number. Your plan is saved there." : `Free. Sign in with the same number to plan it with ${sender.firstName}.`}
                </p>
              )}
            </div>
            <OpenTandemLink onStuck={() => setStuck(true)} />
            {stage !== "already" && (
              <p style={{ textAlign: "center", margin: 0 }}>
                <button onClick={() => navigate(`/swipe?city=${encodeURIComponent(city)}`)} style={{ ...textLink, minHeight: "44px" }}>
                  {stage === "saved" ? `See more in ${city}` : `Keep swiping in ${city}`}
                </button>
              </p>
            )}
            {stage === "accepted" && (
              <p style={{ textAlign: "center", margin: "4px 0 0" }}><button onClick={() => setSendOpen(true)} style={textLink}>Send it to someone else</button></p>
            )}
          </>
        )}

        {stage === "own" && card && (
          <>
            <h1 style={H(34)}>This is your invite</h1>
            <p style={body}>Send it to someone you'd go with.</p>
            <Card card={card} />
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "16px" }}>
              {/* J2-28: Copy link first, WhatsApp as the mint button */}
              <button onClick={copyOwn} style={pill(false)}>Copy link</button>
              <a href={whatsappUrl(shareText(card, shareLink(eventId, code)))} target="_blank" rel="noopener noreferrer" style={{ ...pill(false), background: T.green, color: T.bg }}
                onClick={() => track("share_tapped", { event_id: eventId, channel: "whatsapp", own: true })}>Send on WhatsApp</a>
            </div>
            {note && <p role="status" style={{ color: T.mid, fontSize: "14px", textAlign: "center" }}>{note}</p>}
          </>
        )}

        {stage === "usedup" && card && (
          <>
            <h1 style={H(30)}>You've used your 35 web swipes</h1>
            <p style={body}>Save {card.title} in the app, and see which friends want to go.</p>
            <Card card={card} />
            <button onClick={() => getApp("event_swipes_used_up")} style={{ ...pill(true), marginTop: "16px" }}>Get Tandem free</button>
            <OpenTandemLink onStuck={() => setStuck(true)} />
          </>
        )}

        {deckStage && (
          <>
            {stage === "referral" && sender && (
              <div style={{ marginTop: "16px", borderRadius: "16px", overflow: "hidden", background: T.surface1 }}>
                <Strip sender={sender} text={`${sender.firstName} invited you to Tandem`} />
                <p style={{ ...body, margin: 0, padding: "12px 14px", fontSize: "14px" }}>
                  Swipe on what's on in {city}. Get the app to match with {sender.firstName} and your other friends.
                </p>
              </div>
            )}
            {stage !== "referral" && (
              <>
                <h1 style={H(stage === "over" ? 22 : 24, 700)}>{stage === "notnow" ? "No worries" : stage === "over" ? (isPage && card ? `${card.title} is over` : "This one's over") : "This link doesn't work anymore"}</h1>
                <p style={{ ...body, fontSize: "14px" }}>
                  {stage === "notnow" ? `Here's what else is on in ${city}.` : stage === "over" ? `Here's what's on in ${city} this weekend.` : `Here's what's on in ${city} instead.`}
                </p>
              </>
            )}
            {/* The deck fills a bounded column (handoff Layout); 100dvh minus header and the line above */}
            <div style={{ marginTop: stage === "referral" ? "16px" : 0, height: "calc(100dvh - 180px)", minHeight: "460px", display: "flex", flexDirection: "column" }}>
              <SwipeDeck city={city} />
            </div>
            {isPage && stage === "over" && <ComingUp city={city} />}
          </>
        )}

        {error && <p role="alert" style={{ color: T.fail, fontSize: "14px", marginTop: "12px" }}>{error}</p>}
      </main>

      {phoneOpen && (
        <PhoneSheet variant={mode === "invite" ? "invite" : "event"} sender={sender?.firstName} onClose={notNow} onVerified={onVerified}
          onGetApp={() => { setPhoneOpen(false); getApp("phone_sheet"); }} onStuck={() => setStuck(true)} />
      )}
      {sendOpen && card && (
        <SendSheet card={card} referralCode={session?.referralCode} onClose={() => setSendOpen(false)} onSent={(m) => { setSendOpen(false); setNote(m); }} />
      )}
      {match && card && (
        <MatchScreen match={match} card={card} onGetApp={() => { setMatch(null); getApp("match"); }}
          onKeepSwiping={() => setMatch(null)} onStuck={() => setStuck(true)} />
      )}
      {showPopup && <DesktopAppPrompt onClose={() => setShowPopup(false)} />}
      {stuck && <OpenInBrowser onClose={() => setStuck(false)} />}
    </div>
  );
}
