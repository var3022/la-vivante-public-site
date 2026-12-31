import test from "node:test";
import assert from "node:assert/strict";
import {readInitialPublicContent} from "../src/lib/cms/publicContentInitial.ts";
import {publicCatalog} from "../src/lib/cms/contentCatalog.ts";
import {seoFixture} from "./seo-fixture.mjs";

test("SSR exposes latest validated owner-published room facts and prices without rebuild or cache", async()=>{
  let current=seoFixture("alpha",8123);
  let requests=0;
  const fetcher=async(url,opts)=>{
    requests++;
    assert.equal(url,"https://lavivantegroups.com/.netlify/functions/public-content");
    assert.equal(opts.method,"GET");
    assert.equal(opts.cache,"no-store");
    assert.equal(opts.credentials,"omit");
    assert.equal(opts.redirect,"error");
    return Response.json(current);
  };
  let seed=await readInitialPublicContent("production","lavivantegroups.com",fetcher);
  let catalog=publicCatalog(seed.content,seed.media.manifest);
  assert.equal(catalog.roomCategories[2].id,"penthouse");
  assert.equal(catalog.roomCategories[2].description,"Synthetic Room alpha");
  assert.equal(catalog.packages[0].prices.penthouse.discounted,8123);
  current=seoFixture("beta",7345);
  seed=await readInitialPublicContent("production","lavivantegroups.com",fetcher);
  catalog=publicCatalog(seed.content,seed.media.manifest);
  assert.equal(catalog.roomCategories[2].description,"Synthetic Room beta");
  assert.equal(catalog.packages[0].prices.penthouse.discounted,7345);
  assert.equal(requests,2);
});
test("preview and unrecognized host cannot request production content",async()=>{
  const never=()=>{throw Error("unexpected request")};
  for(const [mode,host] of [["preview","lavivantegroups.com"],["production","preview.netlify.app"],["production","lavivantegroups.com.evil.example"],[undefined,"lavivantegroups.com"]]){
    const seed=await readInitialPublicContent(mode,host,never);
    assert.equal(seed.content.status,"loading");
    assert.equal(seed.fetchedAt,0);
  }
});
test("SSR invalid or unavailable store fails closed: no stale offer prices",async()=>{
  for(const fetcher of [
    async()=>Response.json({status:"unavailable"},{status:503}),
    async()=>Response.json({status:"disabled"},{status:503}),
    async()=>Response.json({status:"unpublished"},{status:404}),
    async()=>Response.json({schemaVersion:1,revision:"bad"}),
    async()=>{throw Error("network error")},
  ]){
    const seed=await readInitialPublicContent("production","lavivantegroups.com",fetcher);
    assert.equal(seed.content.status,"unavailable");
    assert.equal(publicCatalog(seed.content).ratesReady,false);
    assert.equal(seed.fetchedAt,0);
  }
});
test("only authorized initial baseline permits bundled SSR tariffs in enabled production",async()=>{
  for(const [status,body] of [[404,"baseline"]]){
    const seed=await readInitialPublicContent("production","lavivantegroups.com",async()=>Response.json({status:body},{status}));
    assert.equal(seed.content.status,"bundled");
    assert.equal(publicCatalog(seed.content).ratesReady,true);
  }
});
test("invalid published gallery must not cause obsolete photo fallback",async()=>{
  const seed=await readInitialPublicContent("production","lavivantegroups.com",async()=>Response.json({
    ...seoFixture("alpha",8123),mediaStatus:"published",mediaManifest:{schemaVersion:0},
  }));
  assert.equal(seed.content.status,"published");
  assert.equal(seed.media.unavailable,true);
  assert.equal(publicCatalog(seed.content,seed.media.manifest,seed.media.unavailable).roomCategories[0].gallery.length,0);
});
