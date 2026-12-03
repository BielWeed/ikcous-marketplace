import assert from "node:assert/strict";
import test from "node:test";
import { readCallsites } from "./callsites.mjs";

const branch = (text) =>
  `fetch(e.request).then(r=>r).catch(err=>{console.warn('${text}',err); if(cached)return cached; throw err;});`;
const sw = `${branch("[SW] Supabase image fetch failed:")}\n${branch("[SW] Fetch failed for:")}`;
const entry = `async function warm(){ reg.active.postMessage({type:'WARM_CACHE',urls}); }`;
test("AST derives the worker fetch callsites and verifies SW-only WARM_CACHE delegation", () => {
  const result = readCallsites(sw, entry);
  assert.deepEqual(result.logo, { lineNumber: 0, columnNumber: 0 });
  assert.deepEqual(result.root, { lineNumber: 1, columnNumber: 0 });
  assert.equal(result.warmer, null);
  assert.equal(readCallsites(`\n  ${sw}`, entry).logo.lineNumber, 1);
  assert.equal(readCallsites(`\n  ${sw}`, entry).logo.columnNumber, 2);
});
for (const [name, worker, client] of [
  [
    "duplicate worker branch",
    `${sw}\n${branch("[SW] Fetch failed for:")}`,
    entry,
  ],
  [
    "warning outside catch",
    sw.replace(".catch(err=>{console.warn", "; console.warn"),
    entry,
  ],
  ["wrong fetch argument", sw.replace("e.request", "e.other"), entry],
  ["missing warm message", sw, entry.replace("WARM_CACHE", "OTHER")],
  [
    "duplicate warm message",
    sw,
    entry + entry.replace("function warm", "function warm2"),
  ],
  [
    "forbidden client warmed-routes cache",
    sw,
    `async function warm(){ reg.active.postMessage({type:'WARM_CACHE',urls}); await caches.open('warmed-routes'); }`,
  ],
])
  test(`AST rejects ${name}`, () =>
    assert.throws(() => readCallsites(worker, client)));
