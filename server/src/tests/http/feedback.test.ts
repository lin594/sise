import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import { createFeedbackRouter } from "../../http/feedback.js";
import { createFeedbackStore, type Feedback } from "../../persistence/feedback-store.js";

async function withServer(router: ReturnType<typeof createFeedbackRouter>, exercise: (url: string) => Promise<void>) {
  const app = express();
  app.use("/feedback", router);
  app.get("/health", (_request, response) => response.json({ ok: true }));
  const server = createServer(app).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    await exercise(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${url}/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("feedback accepts only its fixed fields and strips the transport envelope from storage", async () => {
  const saved: Feedback[] = [];
  const router = createFeedbackRouter({ append: async (entry) => { saved.push(entry); } });
  await withServer(router, async (url) => {
    const rejected = [
      { category: "unknown", message: "普通文字" },
      { category: "other", message: "只想建议字体更大", nickname: "示例昵称" },
      { category: "other", message: "字".repeat(241) },
      { category: "other", message: "<script>示例</script>" },
      { category: "rules", message: "牌局凭证 pt_0123456789abcdef" },
      { category: "rules", message: "房间地址 https://example.test/invite/example" },
      { category: "rules", message: "我的手牌：紅砲 紅兵" },
      { category: "rules", message: "roomId: abc123" },
      { category: "rules", message: "房号：A1B2C3" },
      { category: "other", message: "姓名：张三" },
      { category: "other", message: "昵称: player_01" },
      { category: "blocked", message: "手机号：１３９００００００００" },
      { category: "other", message: "地址 192.0.2.10" },
    ];
    for (const entry of rejected) {
      const response = await post(url, entry);
      assert.equal(response.status, 400, JSON.stringify(entry));
      const result = await response.json();
      assert.equal(result.ok, false);
      assert.deepEqual(Object.keys(result).sort(), ["code", "message", "ok"]);
    }
    const tooLarge = await post(url, { category: "other", message: "字".repeat(5_000) });
    assert.equal(tooLarge.status, 413);
    assert.equal((await tooLarge.json()).code, "feedback_too_large");
    const malformed = await fetch(`${url}/feedback`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{whoops",
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).code, "invalid_feedback");
    const accepted = await post(url, { category: "text-size", message: "  横屏时牌字太小。\r\n请加大。  " }, {
      "Cookie": "sid=not-collected",
      "X-Forwarded-For": "198.51.100.1",
      "Authorization": "Bearer not-collected",
    });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.headers.get("cache-control"), "no-store");
    assert.deepEqual(await accepted.json(), { ok: true });
    assert.equal((await post(url, { category: "rules" })).status, 201);
    const chineseColonFeedback = [
      { category: "text-size", message: "手牌：翻页时字太小。" },
      { category: "blocked", message: "昵称：修改时键盘遮挡。" },
      { category: "other", message: "房号：入口不好找。" },
    ];
    for (const entry of chineseColonFeedback) {
      const response = await post(url, entry);
      assert.equal(response.status, 201, JSON.stringify(entry));
    }
    assert.deepEqual(saved, [
      { category: "text-size", message: "横屏时牌字太小。\n请加大。" },
      { category: "rules", message: "" },
      ...chineseColonFeedback,
    ]);
    assert.equal((await fetch(`${url}/feedback`)).status, 404);
  });
});

test("feedback has one shared rate limit and reports store failures without affecting health", async () => {
  let now = 1;
  let attempts = 0;
  const router = createFeedbackRouter({ append: async () => {
    attempts += 1;
    throw new Error("private storage error");
  } }, 1, () => now);
  await withServer(router, async (url) => {
    const feedback = { category: "other", message: "改进口吻" };
    const failed = await post(url, feedback, { "X-Forwarded-For": "198.51.100.1" });
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { ok: false, code: "feedback_unavailable", message: "反馈暂时无法保存，请稍后再试。" });
    const blocked = await post(url, feedback, { "X-Forwarded-For": "198.51.100.2" });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("retry-after"), "60");
    assert.equal(attempts, 1);
    assert.equal((await fetch(`${url}/health`)).status, 200);
    now += 60_000;
    assert.equal((await post(url, feedback)).status, 503);
    assert.equal(attempts, 2);
  });
});

test("missing or malformed production Redis settings don't fall back to temporary storage", async () => {
  const entry = { category: "rules", message: "本地规则反馈" };
  await createFeedbackStore(undefined, false).append(entry);
  await assert.rejects(createFeedbackStore(undefined, true).append(entry), /storage unavailable/);
  await assert.rejects(createFeedbackStore("bad-redis-url", true).append(entry), /storage unavailable/);
});
