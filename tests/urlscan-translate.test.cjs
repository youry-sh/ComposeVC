const assert = require("node:assert/strict");
const test = require("node:test");

const { translateShodanQuery } = require("../electron/tools/urlscanTool.cjs");

test("bare markers become title/domain clauses without a leading wildcard", () => {
  // urlscan rejects leading wildcards for anonymous users (HTTP 403), so the
  // keyless fallback must never emit *marker*.
  const result = translateShodanQuery("litellm");
  assert.equal(result.query, "(page.title:litellm OR page.domain:litellm)");
  assert.equal(result.dropped.length, 0);
  assert.doesNotMatch(result.query, /\*/);
});

test("http.html: is mapped to page.title instead of being dropped", () => {
  const result = translateShodanQuery('http.html:"litellm"');
  assert.equal(result.query, "page.title:litellm");
  assert.deepEqual(result.dropped, []);
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0], /not indexed by urlscan/);
});

test("product: covers the Server header and the page title", () => {
  const result = translateShodanQuery("product:ollama country:RU");
  assert.equal(result.query, "(page.server:ollama OR page.title:ollama) page.country:RU");
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0], /no urlscan banner field/);
});

test("mapped Shodan fields keep their urlscan equivalents", () => {
  assert.equal(translateShodanQuery("hostname:example.com").query, "page.domain:example.com");
  assert.equal(translateShodanQuery("asn:13335").query, "page.asn:AS13335");
  assert.equal(translateShodanQuery("net:1.2.3.0/24").query, 'page.ip:"1.2.3.0/24"');
  assert.equal(
    translateShodanQuery('http.html:"Open WebUI" OR title:"New API"').query,
    'page.title:"Open WebUI" OR page.title:"New API"'
  );
});

test("negation and unmapped fields stay honest", () => {
  assert.equal(translateShodanQuery("hostname:example.com -country:RU").query, "page.domain:example.com NOT page.country:RU");
  const dropped = translateShodanQuery("port:80 AND");
  assert.equal(dropped.query, "");
  assert.deepEqual(dropped.dropped, ["port:80"]);
});
