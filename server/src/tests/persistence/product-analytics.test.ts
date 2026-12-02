import assert from "node:assert/strict";
import test from "node:test";
import { anonymizeEvent, dayLabel, dayNumber, DAY_MS, validateProductEvent } from "../../analytics/events.js";
import { ProductAnalytics } from "../../analytics/runtime.js";
import { summarizeMetrics } from "../../analytics/report.js";
import { RedisProductEventStore, ANALYTICS_PREFIX } from "../../analytics/redis-store.js";
import { createClient } from "redis";
const secret = "test-analytics-secret-not-a-game-token";
const token = `gp_${"a".repeat(48)}`;
const event = (name = "app_open", id = "test") => anonymizeEvent({ name, id }, token, secret, "server")!;

test("analytics rejects sensitive and arbitrary input rather than copying it", () => {
  for (const field of ["token", "nickname", "privateHand", "roomToken", "ip", "url", "error"]) {
    assert.equal(validateProductEvent({ name: "app_open", id: "x", [field]: "private" }, "client"), false);
  }
  assert.equal(validateProductEvent({ name: "round_complete", id: "x" }, "client"), false);
  assert.equal(validateProductEvent({ name: "app_open", id: "x", humans: 4 }, "client"), false);
  assert.equal(validateProductEvent({ name: "practice_start", id: "x", durationMs: Infinity }, "client"), false);
  const serialized = JSON.stringify(event());
  assert.equal(serialized.includes(token), false);
  assert.equal(serialized.includes("test-analytics-secret"), false);
  assert.equal(event().actor.length, 64);
  assert.notEqual(event().actor, anonymizeEvent({ name: "app_open", id: "test" }, token, secret + "other", "server")!.actor);
});
test("lesson and declaration dimensions accept only authoritative fixed values", () => {
  const lesson = { name: "tutorial_step", id: "room-token", visitId: "room-token", mode: "tutorial", tutorialStep: 1 };
  const declaration = { name: "declaration_result", id: "room-seat", mode: "friends", outcome: "failed", declarationStage: "fish" };
  for (const input of [lesson, declaration]) {
    assert.equal(validateProductEvent(input, "client"), false);
    assert.equal(validateProductEvent(input, "server"), true);
  }
  for (const tutorialStep of [0, 8, 1.5, "1", null, undefined]) {
    assert.equal(validateProductEvent({ ...lesson, tutorialStep }, "server"), false);
  }
  for (const declarationStage of ["other", 1, null, undefined]) {
    assert.equal(validateProductEvent({ ...declaration, declarationStage }, "server"), false);
  }
  assert.equal(validateProductEvent({ ...lesson, mode: "friends" }, "server"), false);
  assert.equal(validateProductEvent({ ...declaration, mode: "practice" }, "server"), false);
  assert.equal(validateProductEvent({ ...declaration, outcome: "started" }, "server"), false);
  assert.equal(validateProductEvent({ ...declaration, durationMs: 100 }, "server"), false);
  assert.equal(validateProductEvent({ ...lesson, hand: ["card"] }, "server"), false);
  assert.equal(validateProductEvent({ name: "app_open", id: "x", tutorialStep: 1 }, "client"), false);
  assert.equal(validateProductEvent({ name: "app_open", id: "x", declarationStage: "fish" }, "client"), false);
  const serialized = JSON.stringify(anonymizeEvent(lesson, token, secret, "server"));
  assert.equal(serialized.includes("room-token"), false);
  assert.equal(serialized.includes(token), false);
  assert.equal(anonymizeEvent(lesson, token, secret, "server")?.tutorialStep, 1);
  assert.equal(
    anonymizeEvent(declaration, token, secret, "server")?.id,
    anonymizeEvent({ ...declaration, outcome: "ready" }, token, secret, "server")?.id,
  );
});

test("reports show an exclusive highest-step distribution and timed declarations outside ordinary funnels", () => {
  const now = Date.now();
  const report = summarizeMetrics([{ day: dayNumber(now), counts: {
    "tutorial:highest:2": "5",
    "tutorial:highest:7": "2",
    "declaration:friends:fish:ready": "2",
    "declaration:friends:fish:failed": "1",
    "declaration:match:kong:failed": "3",
  } }], now);
  assert.deepEqual(report.tutorialHighestStep.map(bucket => bucket.attempts), [0, 5, 0, 0, 0, 0, 2]);
  assert.deepEqual(report.declarationTimeouts.friends.fish, { submitted: 2, timedOut: 1, rate: 1 / 3 });
  assert.deepEqual(report.declarationTimeouts.match.kong, { submitted: 0, timedOut: 3, rate: 1 });
  assert.deepEqual(report.declarationTimeouts.match.fish, { submitted: 0, timedOut: 0, rate: null });
  assert.equal(report.firstRoundActivation.rate, null);
  assert.equal(report.playAgain.rate, null);
});

test("failed and saturated stores never throw into gameplay or retain raw credentials", async () => {
  let release!: () => void;
  const captured: unknown[] = [];
  const analytics = new ProductAnalytics({ record: async e => { captured.push(e); await new Promise<void>(resolve => { release = resolve; }); throw Error("down"); } }, secret, 2);
  for (let i = 0; i < 10; i++) assert.doesNotThrow(() => analytics.emit({ name: "app_open", id: String(i) }, token));
  assert.equal(analytics.status().queued, 2);
  assert.equal(analytics.status().dropped, 7);
  assert.equal(JSON.stringify(captured).includes(token), false);
  await analytics.close(); release();
});
test("retention excludes immature calendar cohorts and empty metrics stay unknown", () => {
  const now = Date.UTC(2026, 8, 10, 4);
  const today = dayNumber(now);
  const report = summarizeMetrics([
    { day: today - 8, counts: { retention_eligible: "10", return1: "5", return7: "3" } },
    { day: today - 7, counts: { "events:client:app_open:unknown:started": "5" } },
    { day: today - 1, counts: { retention_eligible: "20", return1: "9", "events:client:app_open:unknown:started": "20" } },
  ], now);
  assert.deepEqual(report.d7, { numerator: 3, denominator: 10, rate: .3 });
  assert.deepEqual(report.d1, { numerator: 5, denominator: 10, rate: .5 });
  assert.equal(report.firstRoundActivation.rate, null);
  assert.equal(dayNumber(Date.UTC(2026, 8, 9, 16)), today);
});

test("missing target days exclude matured retention cohorts instead of inventing zero", () => {
  const now = Date.UTC(2026, 8, 10, 4), today = dayNumber(now);
  const report = summarizeMetrics([
    { day: today - 8, counts: { retention_eligible: "10" } },
    { day: today - 4, counts: { retention_eligible: "4" } },
    { day: today - 3, counts: { "events:client:app_open:unknown:started": "1" } },
  ], now);
  assert.deepEqual(report.d1, { numerator: 0, denominator: 4, rate: 0 });
  assert.deepEqual(report.d7, { numerator: 0, denominator: 0, rate: null });
  assert.deepEqual(report.retentionCoverage.d1, { matureCohorts: 2, measuredCohorts: 1, excludedParticipants: 10, missingTargetDays: [dayLabel(today - 7)] });
  assert.deepEqual(report.retentionCoverage.d7.missingTargetDays, [dayLabel(today - 1)]);
});

test("backfilled counters are not target-day collection evidence", () => {
  const now = Date.UTC(2026, 8, 10, 4), today = dayNumber(now);
  const cohort = { day: today - 8, counts: { retention_eligible: "10", return7: "3" } };
  const backfill = { day: today - 1, counts: { activated: "1" } };
  assert.equal(summarizeMetrics([cohort, backfill], now).d7.rate, null);
  const observed = { ...backfill, counts: { ...backfill.counts, "events:server:round_start:practice:started": "1" } };
  assert.equal(summarizeMetrics([cohort, observed], now).d7.rate, .3);
});

const redisUrl = process.env.ANALYTICS_TEST_REDIS_URL;
test("real Redis atomically dedupes events, attributes invite reorder, preserves TTL and isolates data", { skip: !redisUrl }, async () => {
  const client = createClient({ url: redisUrl });
  client.on("error", () => {});
  await client.connect();
  const stores = [new RedisProductEventStore(redisUrl!), new RedisProductEventStore(redisUrl!)];
  try {
    for await (const keys of client.scanIterator({ MATCH: `${ANALYTICS_PREFIX}*` })) if (keys.length) await client.unlink(keys);
    const opening = event();
    await Promise.all(stores.map(store => store.record(opening)));
    const daily = `${ANALYTICS_PREFIX}day:${dayNumber(opening.at)}`;
    assert.equal(await client.hGet(daily, "events:server:app_open:unknown:started"), "1");
    const actorKey = `${ANALYTICS_PREFIX}actor:${opening.actor}`;
    const ttl = await client.pTTL(actorKey);
    assert.ok(ttl > 29 * DAY_MS && ttl <= 30 * DAY_MS);
    assert.ok(await client.pTTL(daily) > 89 * DAY_MS);
    const invite = (name: string) => anonymizeEvent({ name, id: name, visitId: "shared_visit", mode: "friends" }, token, secret, "server")!;
    await stores[0].record(invite("invite_join_success"));
    await stores[0].record(invite("invite_open"));
    assert.equal(await client.hGet(daily, "invite_opened"), "1");
    assert.equal(await client.hGet(daily, "invite_joined"), "1");
    const round = (name: string, visitId: string) => anonymizeEvent({ name, id: visitId, visitId, mode: "practice" }, token, secret, "server")!;
    await stores[0].record({ ...round("round_start", "teaching"), mode: "tutorial" });
    await stores[0].record({ ...round("round_complete", "teaching"), mode: "tutorial" });
    assert.equal(await client.hGet(daily, "activated"), null);
    assert.equal(await client.hGet(daily, "first_completed"), null);

    const lesson = (step: number, visitId: string, at = opening.at) => anonymizeEvent({
      name: "tutorial_step", id: visitId, visitId, mode: "tutorial", tutorialStep: step,
    }, token, secret, "server", at)!;
    await Promise.all(stores.map(store => store.record(lesson(1, "lesson-a"))));
    await stores[0].record(lesson(3, "lesson-a", opening.at + DAY_MS));
    await stores[0].record(lesson(2, "lesson-a"));
    await stores[0].record(lesson(1, "lesson-a"));
    await stores[0].record(lesson(1, "lesson-b"));
    assert.equal(await client.hGet(daily, "tutorial:highest:1"), "1");
    assert.equal(await client.hGet(daily, "tutorial:highest:2"), null);
    assert.equal(await client.hGet(daily, "tutorial:highest:3"), "1");
    assert.equal(await client.hGet(`${ANALYTICS_PREFIX}day:${dayNumber(opening.at) + 1}`, "tutorial:highest:3"), null);
    const lessonKey = `${ANALYTICS_PREFIX}tutorial:${lesson(1, "lesson-a").visit}`;
    const lessonTtl = await client.pTTL(lessonKey);
    await stores[0].record(lesson(7, "lesson-a"));
    assert.equal(await client.hGet(daily, "tutorial:highest:3"), "0");
    assert.equal(await client.hGet(daily, "tutorial:highest:7"), "1");
    assert.ok(lessonTtl > 29 * DAY_MS && await client.pTTL(lessonKey) <= lessonTtl);

    const declaration = (stage: "fish" | "kong", outcome: "ready" | "failed") => anonymizeEvent({
      name: "declaration_result", id: "same-seat-round", mode: "friends", declarationStage: stage, outcome,
    }, token, secret, "server", opening.at)!;
    await stores[0].record(declaration("fish", "ready"));
    await stores[1].record(declaration("fish", "failed"));
    await stores[1].record(declaration("kong", "failed"));
    assert.equal(await client.hGet(daily, "declaration:friends:fish:ready"), "1");
    assert.equal(await client.hGet(daily, "declaration:friends:fish:failed"), null);
    assert.equal(await client.hGet(daily, "declaration:friends:kong:failed"), "1");
    assert.equal(await client.hGet(daily, "activated"), null);
    assert.equal(await client.hGet(daily, "first_completed"), null);
    assert.equal(await client.hGet(daily, "replay_started"), null);

    await stores[0].record(round("round_start", "r1"));
    await stores[0].record(round("round_complete", "r1"));
    await stores[0].record(round("round_complete", "r1"));
    await stores[0].record(round("round_start", "r2"));
    assert.equal(await client.hGet(daily, "first_completed"), "1");
    assert.equal(await client.hGet(daily, "replay_started"), "1");
    assert.ok(await client.pTTL(actorKey) <= ttl, "ordinary events cannot extend actor retention");
    for await (const keys of client.scanIterator({ MATCH: `${ANALYTICS_PREFIX}*` })) {
      for (const key of keys) {
        assert.equal(key.includes(token), false);
        const type = await client.type(key);
        const serialized = type === "hash" ? JSON.stringify(await client.hGetAll(key)) : await client.get(key);
        assert.equal(serialized?.includes(token), false);
        assert.equal(serialized?.includes("nickname"), false);
      }
    }
    await client.pExpire(actorKey, 1);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(await client.exists(actorKey), 0);
  } finally {
    await Promise.all(stores.map(store => store.close()));
    for await (const keys of client.scanIterator({ MATCH: `${ANALYTICS_PREFIX}*` })) if (keys.length) await client.unlink(keys);
    client.destroy();
  }
});
