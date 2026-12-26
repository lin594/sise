import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createClient } from "redis";
import { RedisFeedbackStore } from "../../persistence/feedback-store.js";

const redisUrl = process.env.ANALYTICS_TEST_REDIS_URL;
test("real Redis bounds feedback capacity, expires each record and permits reopening the store", { skip: !redisUrl }, async () => {
  const prefix = `sise:test-feedback:{${randomUUID()}}:`;
  const inspect = createClient({ url: redisUrl });
  await inspect.connect();
  const store = new RedisFeedbackStore(redisUrl!, prefix, 3, 2);
  const reopened = new RedisFeedbackStore(redisUrl!, prefix, 3, 2);
  const index = `${prefix}recent`;
  try {
    await store.append({ category: "rules", message: "第一条" });
    const [oldest] = await inspect.lRange(index, 0, -1);
    await store.append({ category: "blocked", message: "第二条" });
    store.close();
    await reopened.append({ category: "other", message: "第三条" });
    const retained = await inspect.lRange(index, 0, -1);
    assert.equal(retained.length, 2);
    assert.equal(await inspect.exists(oldest), 0);
    const entries = await inspect.mGet(retained);
    assert.deepEqual(entries.map((value) => JSON.parse(value!)), [
      { category: "other", message: "第三条" },
      { category: "blocked", message: "第二条" },
    ]);
    for (const key of retained) {
      const ttl = await inspect.ttl(key);
      assert.ok(ttl > 0 && ttl <= 3, String(ttl));
    }
    await delay(3200);
    assert.equal(await inspect.exists(retained), 0);
    assert.equal(await inspect.exists(index), 0);
  } finally {
    store.close();
    reopened.close();
    const remaining = await inspect.keys(`${prefix}*`);
    if (remaining.length) await inspect.del(remaining);
    await inspect.quit();
  }
});
