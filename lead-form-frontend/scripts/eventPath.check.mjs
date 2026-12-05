// Run: node scripts/eventPath.check.mjs  (must match Spring's EventPageServiceTest.slug)
import assert from "node:assert/strict";
import { slugOf, eventPath } from "../src/lib/eventPath.js";

assert.equal(slugOf("Comedy Night </script> @ Café"), "comedy-night-script-cafe");
assert.equal(slugOf("दिवाली मेला"), "event");
assert.equal(slugOf(null), "event");
assert.equal(slugOf("Lecture Festival | Curated by Pint of View"), "lecture-festival-curated-by-pint-of-view");
const long = slugOf("A very long event title that keeps going and going well past sixty characters");
assert.ok(long.length <= 60 && !long.endsWith("-"), long);
assert.equal(eventPath("Delhi-NCR", { id: "6affc65023571c966ad782af", title: "X", fullTitle: "Rave - Delhi" }),
  "/events/delhi-ncr/rave-delhi-6affc65023571c966ad782af");
console.log("eventPath ok");
