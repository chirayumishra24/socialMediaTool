import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeMedia,
  validatePublishPayload,
  publishOutcome,
  parseUsageHeaders,
  usageBlockMs,
  claimBlocker,
  isStalePublishing,
  selectPrimaryMetaPage,
  STALE_PUBLISHING_MS,
} from "../src/lib/meta/publish-rules.js";

const IMG = "https://storage.googleapis.com/bucket/social-media/skillizee/1-a.jpg";
const IMG2 = "https://storage.googleapis.com/bucket/social-media/skillizee/2-b.jpg";
const VID = "https://storage.googleapis.com/bucket/social-media/skillizee/3-c.mp4";
const base = { caption: "Hello", platforms: ["instagram"] };

test("normalizeMedia: legacy single URL, video sniffing, explicit type wins", () => {
  assert.deepEqual(normalizeMedia({}), { kind: "none", items: [] });
  assert.equal(normalizeMedia({ mediaUrl: IMG }).kind, "image");
  assert.equal(normalizeMedia({ mediaUrl: VID }).kind, "video");
  assert.equal(normalizeMedia({ mediaUrl: VID + "?alt=media&token=x" }).kind, "video");
  // A pasted URL with no extension is a video only when the client says so.
  assert.equal(normalizeMedia({ mediaUrl: "https://cdn.example.com/v/123" }).kind, "image");
  assert.equal(normalizeMedia({ mediaUrl: "https://cdn.example.com/v/123", mediaType: "video" }).kind, "video");
  assert.equal(normalizeMedia({ mediaUrl: VID, mediaType: "image" }).kind, "image");
});

test("normalizeMedia: several URLs make a carousel with per-item video flags", () => {
  const m = normalizeMedia({ mediaUrls: [IMG, " ", VID] });
  assert.equal(m.kind, "carousel");
  assert.deepEqual(m.items.map((i) => i.isVideo), [false, true]);
  assert.equal(normalizeMedia({ mediaUrls: [IMG] }).kind, "image");
});

test("validatePublishPayload: carousel size and Facebook video rules", () => {
  assert.equal(validatePublishPayload({ ...base, mediaUrls: [IMG, IMG2] }), null);
  assert.match(validatePublishPayload({ ...base, mediaUrls: [IMG], mediaType: "carousel" }), /2–10 items/);
  assert.match(validatePublishPayload({ ...base, mediaUrls: Array(11).fill(IMG) }), /has 11/);
  assert.equal(validatePublishPayload({ ...base, mediaUrls: [IMG, VID] }), null, "IG carousels may mix video");
  assert.match(
    validatePublishPayload({ ...base, platforms: ["instagram", "facebook"], mediaUrls: [IMG, VID] }),
    /Facebook multi-photo posts accept images only/
  );
});

test("validatePublishPayload: existing rules still hold", () => {
  assert.match(validatePublishPayload({ ...base, caption: " " }), /Caption/);
  assert.match(validatePublishPayload({ ...base, platforms: ["tiktok"] }), /Unsupported platform/);
  assert.match(validatePublishPayload(base), /required to publish to Instagram/);
  assert.equal(validatePublishPayload({ ...base, platforms: ["facebook"] }), null, "text-only Facebook post");
  assert.match(validatePublishPayload({ ...base, mediaUrl: "blob:http://x/1" }), /blob:/);
  assert.match(validatePublishPayload({ ...base, mediaUrls: [IMG, "http://localhost/a.jpg"] }), /^Item 2:/);
  assert.match(validatePublishPayload({ ...base, mediaUrl: IMG, mediaType: "story" }), /Unknown media type/);
});

test("publishOutcome distinguishes partial from success and failure", () => {
  assert.equal(publishOutcome([{}], []), "published");
  assert.equal(publishOutcome([{}], [{ platform: "facebook" }]), "partial");
  assert.equal(publishOutcome([], [{ platform: "instagram" }]), "failed");
  assert.equal(publishOutcome([], []), "failed");
});

test("parseUsageHeaders reads app, page and business-use-case usage", () => {
  const h = (obj) => ({ get: (n) => obj[n] ?? null });
  assert.equal(parseUsageHeaders(h({})), null);
  assert.deepEqual(parseUsageHeaders(h({ "x-app-usage": '{"call_count":12,"total_cputime":3,"total_time":40}' })),
    { maxPercent: 40, regainMinutes: 0 });
  const buc = JSON.stringify({ "1789": [{ type: "instagram", call_count: 97, total_cputime: 5, total_time: 9, estimated_time_to_regain_access: 0 }] });
  assert.equal(parseUsageHeaders(h({ "x-business-use-case-usage": buc })).maxPercent, 97);
  assert.equal(parseUsageHeaders(h({ "x-app-usage": "not json" })), null);

  assert.equal(usageBlockMs({ maxPercent: 50, regainMinutes: 0 }), 0);
  assert.equal(usageBlockMs({ maxPercent: 96, regainMinutes: 0 }), 5 * 60 * 1000);
  assert.equal(usageBlockMs({ maxPercent: 100, regainMinutes: 12 }), 12 * 60 * 1000);
});

test("claimBlocker only lets a due 'scheduled' row through", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  const row = { status: "scheduled", scheduledAt: "2026-12-09T09:59:00Z" };
  assert.equal(claimBlocker(row, now), null);
  assert.match(claimBlocker({ ...row, scheduledAt: "2026-12-09T10:01:00Z" }, now), /not due/);
  for (const status of ["publishing", "published", "partial", "failed"]) {
    assert.match(claimBlocker({ ...row, status }, now), new RegExp(status));
  }
  assert.match(claimBlocker(null, now), /not found/);
});

test("isStalePublishing flags runs that died mid-publish", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  const at = (msAgo) => new Date(now.getTime() - msAgo).toISOString();
  assert.equal(isStalePublishing({ status: "publishing", claimedAt: at(60_000) }, now), false);
  assert.equal(isStalePublishing({ status: "publishing", claimedAt: at(STALE_PUBLISHING_MS + 1) }, now), true);
  assert.equal(isStalePublishing({ status: "published", claimedAt: at(STALE_PUBLISHING_MS * 2) }, now), false);
});

test("selectPrimaryMetaPage matches the account's Page/IG instead of blindly taking pages[0]", () => {
  const pages = [
    { pageId: "893", pageName: "CCIS", instagram: null },
    { pageId: "117", pageName: "SkilliZee", instagram: { igAccountId: "178", username: "skillizee.io" } },
  ];
  assert.equal(selectPrimaryMetaPage(pages, { fbPageId: "117" }).pageId, "117");
  assert.equal(selectPrimaryMetaPage(pages, { igAccountId: "178" }).pageId, "117");
  assert.equal(selectPrimaryMetaPage(pages, { defaultUsername: "@skillizee.io" }).pageId, "117");
  assert.equal(selectPrimaryMetaPage(pages, {}).pageId, "117");
  assert.equal(selectPrimaryMetaPage([pages[0]], {}).pageId, "893");
  assert.equal(selectPrimaryMetaPage([], {}), null);
});

test("selectPrimaryMetaPage never binds another brand's Page when the account has identifiers", () => {
  // Facebook user admins SkilliZee only, but is connecting CCIS.
  const pages = [
    { pageId: "117", pageName: "SkilliZee", instagram: { igAccountId: "178", username: "skillizee.io" } },
    { pageId: "555", pageName: "Other", instagram: null },
  ];
  assert.equal(selectPrimaryMetaPage(pages, { fbPageId: "893", igAccountId: "999", defaultUsername: "ccis.india" }), null);
  assert.equal(selectPrimaryMetaPage(pages, { fbPageId: "893" }), null);
  assert.equal(selectPrimaryMetaPage(pages, { igAccountId: "999" }), null);
  assert.equal(selectPrimaryMetaPage(pages, { defaultUsername: "@ccis.india" }), null);
  // An exact identifier match still wins even when listed after other pages.
  assert.equal(selectPrimaryMetaPage(pages, { fbPageId: "893", defaultUsername: "skillizee.io" }).pageId, "117");
});
