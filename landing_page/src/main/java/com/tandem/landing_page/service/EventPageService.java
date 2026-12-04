package com.tandem.landing_page.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.text.Normalizer;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.tandem.landing_page.service.LinkPreviewService.esc;
import static com.tandem.landing_page.service.LinkPreviewService.str;

/**
 * Indexable event pages (SEO): /events/{city}/{slug}-{eventId}. Unlike the /e/ share link (noindex), this is
 * the event's own page for search engines: the SPA shell with its title, description, canonical, schema.org
 * Event and the event text inside the React root, so crawlers read it without running JS.
 * The slug is made from the title on every request (no stored field, never clashes because the id is in
 * the path); a wrong city or slug 301s to the right one. Data: event-service's public link lookup.
 */
@Service
public class EventPageService {

    private static final Pattern PATH = Pattern.compile("(?:.*-)?([0-9a-f]{24})");
    private static final Duration TTL = Duration.ofMinutes(5);
    private static final int MAX_CACHED = 2000;
    private static final int MAX_DESCRIPTION = 155;
    private static final int COMING_UP = 6;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final java.util.Set<String> CITY_PAGES = java.util.Set.of("bengaluru", "mumbai");

    /** status 200/404 carry html; 301 carries location; 503 (lookup failed) carries the plain shell. */
    public record Result(int status, String location, String html) {}

    private record Cached(Instant at, Result result) {}

    private record Upcoming(Instant at, String city, List<Map<String, Object>> events) {}

    private final LinkPreviewService previews;
    private final String site;
    private final List<String> cities;
    // ponytail: in-memory per-instance cache, same as LinkPreviewService; one box today
    private final Map<String, Cached> cache = new ConcurrentHashMap<>();
    private volatile Cached sitemap;
    private final Map<String, Upcoming> upcoming = new ConcurrentHashMap<>();

    public EventPageService(LinkPreviewService previews, @Value("${site.url:https://tandem.it.com}") String site,
                            @Value("${sitemap.cities:bengaluru,mumbai,delhi-ncr,pune,hyderabad,chennai,kolkata,goa,chandigarh,jaipur,indore}") List<String> cities) {
        this.previews = previews;
        this.site = site.replaceAll("/+$", "");
        this.cities = cities;
    }

    /**
     * /sitemap-events.xml: every upcoming public event in the website's cities (event-service /events/public/sitemap).
     * A city whose lookup fails is left out and the result isn't cached, so the next fetch tries again.
     * ponytail: one file, fine up to the sitemap limit of 50,000 URLs (11 cities × 500 today); a sitemap index past that.
     */
    public String sitemap() {
        Cached hit = sitemap;
        if (hit != null && hit.at().plus(TTL).isAfter(Instant.now())) return hit.result().html();
        StringBuilder xml = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n");
        boolean complete = true;
        for (String city : cities) {
            Upcoming u = upcoming(city);
            if (u == null) { complete = false; continue; }
            for (Map<String, Object> e : u.events()) {
                xml.append("<url><loc>").append(esc(site + path(u.city(), str(e.get("title")), str(e.get("eventId"))))).append("</loc></url>\n");
            }
        }
        String out = xml.append("</urlset>\n").toString();
        if (complete) sitemap = new Cached(Instant.now(), new Result(200, null, out));
        return out;
    }

    /** A live city's upcoming events (id + title, most popular first) from event-service; null when the lookup failed. */
    @SuppressWarnings("unchecked")
    private Upcoming upcoming(String city) {
        Upcoming hit = upcoming.get(city);
        if (hit != null && hit.at().plus(TTL).isAfter(Instant.now())) return hit;
        Map<String, Object> body = previews.get("/events/public/sitemap", Map.of("city", city));
        if (body == null || !(body.get("events") instanceof List<?> list)) return null;
        List<Map<String, Object>> events = new ArrayList<>();
        for (Object o : list) {
            if (o instanceof Map<?, ?> e && str(e.get("eventId")) != null && PATH.matcher(str(e.get("eventId"))).matches()) {
                events.add((Map<String, Object>) e);
            }
        }
        Upcoming u = new Upcoming(Instant.now(), str(body.get("city")) == null ? city : str(body.get("city")), events);
        upcoming.put(city, u);
        return u;
    }

    public Result page(String city, String slugId) throws IOException {
        Matcher m = PATH.matcher(slugId);
        if (!m.matches()) return notFound();
        String requested = "/events/" + city + "/" + slugId;
        Cached hit = cache.get(requested);
        if (hit != null && hit.at().plus(TTL).isAfter(Instant.now())) return hit.result();

        Map<String, Object> link = previews.fetch(m.group(1), null);
        // Never cached, and never a 404: a blip in event-service must not tell Google the page is gone
        if (link == null) return new Result(503, null, previews.spa());
        Result result;
        @SuppressWarnings("unchecked")
        Map<String, Object> event = (Map<String, Object>) link.get("event");
        if (event == null) {
            result = gone(city); // unknown, deleted or private
        } else {
            String path = path(str(link.get("city")), str(event.get("title")), m.group(1));
            result = !path.equals(requested) ? new Result(301, path, null)
                    : new Result(200, null, render(previews.spa(), site + path, link, comingUp(link, m.group(1))));
        }
        if (cache.size() >= MAX_CACHED) cache.clear();
        cache.put(requested, new Cached(Instant.now(), result));
        return result;
    }

    /**
     * event-service deletes ended events nobody swiped on, 7 days after they end. Their pages send people (and the
     * link's ranking) on to the city instead of a dead end. A city we don't run gets a plain 404.
     */
    private Result gone(String city) throws IOException {
        String c = city.toLowerCase(Locale.ROOT);
        if (CITY_PAGES.contains(c)) return new Result(301, "/" + c, null);
        if (cities.contains(c)) return new Result(301, "/swipe?city=" + c, null);
        return notFound();
    }

    /** An ended event's page lists what's coming up in its city (internal links for crawlers, a next step for people). */
    private List<Map<String, Object>> comingUp(Map<String, Object> link, String eventId) {
        String city = str(link.get("city"));
        if (!Boolean.TRUE.equals(link.get("eventOver")) || city == null || !cities.contains(city)) return List.of();
        Upcoming u = upcoming(city);
        if (u == null) return List.of();
        return u.events().stream().filter(e -> !eventId.equals(e.get("eventId"))).limit(COMING_UP).toList();
    }

    private Result notFound() throws IOException {
        // The React app shows its 404 page; noindex comes from the two-argument fill
        return new Result(404, null, LinkPreviewService.fill(previews.spa(), new LinkPreviewService.Tags(
                LinkPreviewService.DEFAULT_TITLE, LinkPreviewService.DEFAULT_DESCRIPTION, LinkPreviewService.DEFAULT_IMAGE)));
    }

    /** The one right address. Events outside a live city go under /events/india/. */
    static String path(String city, String title, String eventId) {
        return "/events/" + (city == null ? "india" : city.toLowerCase(Locale.ROOT)) + "/" + slug(title) + "-" + eventId;
    }

    /** "Comedy Night @ Café Mondegar!" → "comedy-night-cafe-mondegar". Non-Latin titles become "event". */
    static String slug(String title) {
        String s = Normalizer.normalize(title == null ? "" : title, Normalizer.Form.NFKD)
                .replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-|-$", "");
        if (s.length() > 60) {
            s = s.substring(0, 60);
            int cut = s.lastIndexOf('-');
            s = cut > 20 ? s.substring(0, cut) : s.replaceAll("-$", "");
        }
        return s.isEmpty() ? "event" : s;
    }

    @SuppressWarnings("unchecked")
    static String render(String spa, String url, Map<String, Object> link, List<Map<String, Object>> comingUp) {
        Map<String, Object> event = (Map<String, Object>) link.get("event");
        String title = str(event.get("title")) == null ? "Event" : str(event.get("title"));
        String city = cityName(str(link.get("city")));
        boolean over = Boolean.TRUE.equals(link.get("eventOver"));
        String day = LinkPreviewService.day(event);
        String place = str(event.get("venue")) != null ? str(event.get("venue"))
                : LinkPreviewService.area(str(event.get("location")), str(link.get("city")));
        String where = join(", ", place, city);
        String about = about(event);
        String price = str(event.get("displayPrice"));
        String image = str(event.get("imageUrl")) != null ? str(event.get("imageUrl")) : LinkPreviewService.DEFAULT_IMAGE;

        String summary = join(" · ", day, where);
        String description = clip(join(". ", summary.isEmpty() ? null : summary,
                about != null ? about : "See which friends want to go, on Tandem"), MAX_DESCRIPTION);
        LinkPreviewService.Tags tags = new LinkPreviewService.Tags(
                pageTitle(title, city), description, image);

        StringBuilder head = new StringBuilder()
                .append("<link rel=\"canonical\" href=\"").append(esc(url)).append("\">")
                .append(LinkPreviewService.meta("property", "og:url", url));
        // Google only wants Event data for events that are still on and have a date
        String startsAt = str(event.get("startsAt"));
        if (!over && startsAt != null) head.append(jsonLd(event, title, startsAt, place, city, about, image, url));

        StringBuilder body = new StringBuilder("<main><h1>").append(esc(title)).append("</h1>");
        if (!summary.isEmpty()) body.append("<p>").append(esc(summary)).append("</p>");
        if (over) body.append("<p>This event is over.</p>");
        if (price != null) body.append("<p>").append(esc(price)).append("</p>");
        for (String line : lines(event)) body.append("<p>").append(esc(line)).append("</p>");
        if (!comingUp.isEmpty()) {
            body.append("<h2>Coming up in ").append(esc(city)).append("</h2><ul>");
            for (Map<String, Object> e : comingUp) {
                body.append("<li><a href=\"").append(esc(path(str(link.get("city")), str(e.get("title")), str(e.get("eventId")))))
                        .append("\">").append(esc(str(e.get("title")) == null ? "Event" : str(e.get("title")))).append("</a></li>");
            }
            body.append("</ul>");
        }
        if (link.get("city") != null) {
            String c = str(link.get("city"));
            // ponytail: the cities with their own page (App.jsx /bengaluru, /mumbai); the rest go to the deck
            String more = CITY_PAGES.contains(c) ? "/" + c : "/swipe?city=" + c;
            body.append("<p><a href=\"").append(esc(more)).append("\">More things to do in ").append(esc(city)).append("</a></p>");
        }
        body.append("</main>");

        return LinkPreviewService.fill(spa, tags, head.toString(), body.toString());
    }

    /** "X in Bengaluru | Tandem"; no " in Bengaluru" when the title already says it ("Sonu Nigam | Bengaluru"). Same as LinkPage.jsx. */
    static String pageTitle(String title, String city) {
        boolean named = city == null || title.toLowerCase(Locale.ROOT).contains(city.toLowerCase(Locale.ROOT));
        return title + (named ? "" : " in " + city) + " | Tandem";
    }

    private static String jsonLd(Map<String, Object> event, String title, String startsAt, String place,
                                 String city, String about, String image, String url) {
        Map<String, Object> address = new LinkedHashMap<>();
        address.put("@type", "PostalAddress");
        if (city != null) address.put("addressLocality", city);
        address.put("addressCountry", "IN");
        Map<String, Object> location = new LinkedHashMap<>();
        location.put("@type", "Place");
        location.put("name", place != null ? place : city != null ? city : "India");
        location.put("address", address);

        Map<String, Object> ld = new LinkedHashMap<>();
        ld.put("@context", "https://schema.org");
        ld.put("@type", "Event");
        ld.put("name", title);
        ld.put("startDate", startsAt);
        if (str(event.get("endsAt")) != null) ld.put("endDate", str(event.get("endsAt")));
        ld.put("eventStatus", "https://schema.org/EventScheduled");
        ld.put("eventAttendanceMode", "https://schema.org/OfflineEventAttendanceMode");
        ld.put("location", location);
        ld.put("image", List.of(image));
        if (about != null) ld.put("description", about);
        ld.put("url", url);
        if (event.get("price") instanceof Number price) {
            Map<String, Object> offer = new LinkedHashMap<>();
            offer.put("@type", "Offer");
            offer.put("price", price);
            offer.put("priceCurrency", "INR");
            offer.put("url", url);
            offer.put("availability", "https://schema.org/InStock");
            ld.put("offers", offer);
        }
        try {
            // "<" escaped so a title can never close the script tag
            return "<script type=\"application/ld+json\">" + JSON.writeValueAsString(ld).replace("<", "\\u003c") + "</script>";
        } catch (JsonProcessingException e) {
            return "";
        }
    }

    private static List<String> lines(Map<String, Object> event) {
        List<String> out = new ArrayList<>();
        if (event.get("description") instanceof List<?> list) {
            for (Object o : list) if (str(o) != null) out.add(str(o).trim());
        }
        if (str(event.get("additionalDescription")) != null) out.add(str(event.get("additionalDescription")).trim());
        return out;
    }

    private static String about(Map<String, Object> event) {
        String s = String.join(" ", lines(event)).replaceAll("\\s+", " ").trim();
        return s.isEmpty() ? null : s;
    }

    /** "delhi-ncr" → "Delhi Ncr". */
    static String cityName(String city) {
        if (city == null) return null;
        StringBuilder b = new StringBuilder();
        for (String w : city.split("[-\\s]+")) {
            if (w.isEmpty()) continue;
            b.append(b.isEmpty() ? "" : " ").append(Character.toUpperCase(w.charAt(0))).append(w.substring(1));
        }
        return b.toString();
    }

    private static String clip(String s, int max) {
        if (s.length() <= max) return s;
        int cut = s.lastIndexOf(' ', max - 1);
        return s.substring(0, cut > max / 2 ? cut : max - 1) + "…";
    }

    private static String join(String sep, String... parts) {
        StringBuilder b = new StringBuilder();
        for (String p : parts) if (p != null && !p.isBlank()) b.append(b.isEmpty() ? "" : sep).append(p);
        return b.toString();
    }
}
