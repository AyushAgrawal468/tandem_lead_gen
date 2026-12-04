/** Same slug as Spring's EventPageService.slug: "Comedy Night @ Café!" → "comedy-night-cafe"; non-Latin titles → "event". */
export function slugOf(title) {
  let s = String(title || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (s.length > 60) {
    s = s.slice(0, 60);
    const cut = s.lastIndexOf("-");
    s = cut > 20 ? s.slice(0, cut) : s.replace(/-$/, "");
  }
  return s || "event";
}

/** The event's own page (indexable). Spring 301s to the right city if the event sits elsewhere. */
export const eventPath = (city, card) => `/events/${String(city).toLowerCase()}/${slugOf(card.fullTitle || card.title)}-${card.id}`;
