package com.tandem.landing_page.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.client.RestTemplate;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** Indexable event pages: slug, the one right address, crawlable HTML and safe failure codes. */
class EventPageServiceTest {

    private static final String ID = "6affc65023571c966ad782af";
    private static final String SPA = "<!doctype html><html><head><title>Tandem</title></head><body><div id=\"root\"></div></body></html>";

    private static Map<String, Object> link(boolean over) {
        Map<String, Object> event = new HashMap<>();
        event.put("eventId", ID);
        event.put("title", "Comedy Night </script> @ Café");
        event.put("displayDate", "Sat 19 Dec");
        event.put("startsAt", "2026-12-19T14:30:00Z");
        event.put("venue", "Kenny's Indiranagar");
        event.put("price", 499);
        event.put("displayPrice", "₹499 onwards");
        event.put("description", List.of("Two hours of <b>stand-up</b>."));
        Map<String, Object> link = new HashMap<>();
        link.put("event", event);
        link.put("city", "bengaluru");
        link.put("eventOver", over);
        return link;
    }

    @SuppressWarnings("unchecked")
    private static EventPageService service(Path dir, Object answer) throws Exception {
        Path spa = dir.resolve("spa.html");
        Files.writeString(spa, SPA);
        RestTemplate rest = mock(RestTemplate.class);
        if (answer instanceof RuntimeException ex) when(rest.getForObject(anyString(), eq(Map.class))).thenThrow(ex);
        else when(rest.getForObject(anyString(), eq(Map.class))).thenReturn((Map<String, Object>) answer);
        return new EventPageService(new LinkPreviewService(rest, "https://api", spa.toString()), "https://tandem.it.com/");
    }

    @Test
    void slug() {
        assertEquals("comedy-night-script-cafe", EventPageService.slug("Comedy Night </script> @ Café"));
        assertEquals("event", EventPageService.slug("दिवाली मेला"));
        assertEquals("event", EventPageService.slug(null));
        String longSlug = EventPageService.slug("A very long event title that keeps going and going well past sixty characters");
        assertTrue(longSlug.length() <= 60 && !longSlug.endsWith("-"), longSlug);
    }

    @Test
    void rightAddress_rendersCrawlablePage(@TempDir Path dir) throws Exception {
        EventPageService.Result r = service(dir, link(false)).page("bengaluru", "comedy-night-script-cafe-" + ID);
        assertEquals(200, r.status());
        String html = r.html();
        assertTrue(html.contains("<link rel=\"canonical\" href=\"https://tandem.it.com/events/bengaluru/comedy-night-script-cafe-" + ID + "\">"));
        assertFalse(html.contains("noindex"));
        assertTrue(html.contains("<title>Comedy Night &lt;/script&gt; @ Café in Bengaluru | Tandem</title>"));
        assertTrue(html.contains("<h1>Comedy Night &lt;/script&gt; @ Café</h1>"));
        assertTrue(html.contains("<p>Two hours of &lt;b&gt;stand-up&lt;/b&gt;.</p>"));
        assertTrue(html.contains("<a href=\"/bengaluru\">More things to do in Bengaluru</a>"));
        assertTrue(html.contains("\"@type\":\"Event\""));
        assertTrue(html.contains("\"startDate\":\"2026-12-19T14:30:00Z\""));
        assertTrue(html.contains("\"price\":499"));
        assertEquals(1, html.split("</script>", -1).length - 1, "the title can't close the JSON-LD script");
    }

    @Test
    void wrongSlugOrCity_redirectsToTheRightOne(@TempDir Path dir) throws Exception {
        EventPageService s = service(dir, link(false));
        String right = "/events/bengaluru/comedy-night-script-cafe-" + ID;
        assertEquals(right, s.page("mumbai", "old-title-" + ID).location());
        assertEquals(right, s.page("bengaluru", ID).location());
        assertEquals(301, s.page("Bengaluru", "comedy-night-script-cafe-" + ID).status());
    }

    @Test
    void overEvent_staysUp_withoutEventData(@TempDir Path dir) throws Exception {
        EventPageService.Result r = service(dir, link(true)).page("bengaluru", "comedy-night-script-cafe-" + ID);
        assertEquals(200, r.status());
        assertTrue(r.html().contains("This event is over."));
        assertFalse(r.html().contains("ld+json"));
    }

    @Test
    void unknownEvent_is404_badId_is404_apiDown_is503(@TempDir Path dir) throws Exception {
        Map<String, Object> missing = new HashMap<>();
        missing.put("event", null);
        EventPageService.Result gone = service(dir, missing).page("bengaluru", "x-" + ID);
        assertEquals(404, gone.status());
        assertTrue(gone.html().contains("noindex"));
        assertEquals(404, service(dir, missing).page("bengaluru", "not-an-id").status());
        assertEquals(503, service(dir, new RuntimeException("down")).page("bengaluru", "x-" + ID).status());
    }
}
