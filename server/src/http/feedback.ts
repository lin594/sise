import express, { type ErrorRequestHandler } from "express";
import type { Feedback, FeedbackStore } from "../persistence/feedback-store.js";
import { createRateLimitMiddleware } from "./rate-limit.js";

const categories = new Set(["rules", "text-size", "blocked", "other"]);
const maximumCharacters = 240;
const sensitiveText = [
  /(?:pt|gp)_[a-z\d_-]{8,}/i,
  /https?:\/\/|www\./i,
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i,
  /(?:^|\D)(?:\+?86[ -]?)?1[3-9](?:[ -]?\d){9}(?!\d)/,
  /(?:^|\D)\d{17}[\dx](?!\d)/i,
  /(?:\d{1,3}\.){3}\d{1,3}/,
  /(?:[a-f\d]{0,4}:){3,}[a-f\d]{0,4}/i,
  /(?:playertoken|profiletoken|hostkey|privatehand)\s*[:=]/i,
  /(?:roomid|房号)\s*[:=]\s*[a-z\d_-]{3,}/i,
  /(?:联系方式|手机号|电话|账号|微信号?|qq)\s*[:=]\s*(?:\+?\d[\d -]{4,}|[a-z\d_.-]{3,})/i,
  /身份证(?:号)?\s*[:=]\s*[\dx]{6,}/i,
  /(?:昵称|姓名)\s*[:=]\s*(?:[a-z\d_.-]{2,}|(?![^\n，,。；;]*(?:修改|输入|显示|遮挡|键盘|按钮|入口|字|框|卡|慢|错|没|不|太|无法|不能))[\u4e00-\u9fff·]{2,4}(?:$|[，,。；;\s]))/i,
  /(?:手牌(?:列表)?)\s*[:=]\s*[^\n]*(?:[红紅绿綠黄黃白]\s*[帥帅將将仕士相象俥车車傌马馬炮砲包兵卒]|金(?:条)?\s*[公侯伯子男]|(?:red|green|yellow|white|gold)_[a-z]+|[\[{])/i,
];

function parseFeedback(body: unknown): Feedback | "sensitive_text" | "invalid_feedback" {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "invalid_feedback";
  const data = body as { category?: unknown; message?: unknown };
  if (Object.keys(data).some((key) => key !== "category" && key !== "message") ||
      typeof data.category !== "string" || !categories.has(data.category) ||
      (data.message !== undefined && typeof data.message !== "string")) return "invalid_feedback";
  const message = (data.message ?? "").trim().replace(/\r\n?/g, "\n");
  if ([...message].length > maximumCharacters ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|<\/?[a-z][^>]*>/i.test(message)) return "invalid_feedback";
  const scanText = message.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "");
  if (sensitiveText.some((pattern) => pattern.test(scanText))) return "sensitive_text";
  return { category: data.category, message };
}

const invalidJson: ErrorRequestHandler = (error, _request, response, _next) => {
  const tooLarge = error.status === 413;
  response.status(tooLarge ? 413 : 400).json({
    ok: false,
    code: tooLarge ? "feedback_too_large" : "invalid_feedback",
    message: tooLarge ? "反馈内容太长，请缩短后再提交。" : "无法读取反馈，请检查内容后重试。",
  });
};

export function createFeedbackRouter(store: FeedbackStore, maxRequests = 30, now = Date.now) {
  const router = express.Router();
  const limit = createRateLimitMiddleware({
    maxRequests,
    windowMs: 60_000,
    key: () => "feedback",
    now,
    message: "反馈提交较多，请稍候再试。",
  });
  router.post(
    "/",
    (_request, response, next) => {
      response.setHeader("Cache-Control", "no-store");
      next();
    },
    limit,
    express.json({ limit: "4kb", inflate: false }),
    async (request, response) => {
      const feedback = parseFeedback(request.body);
      if (typeof feedback === "string") {
        response.status(400).json({
          ok: false,
          code: feedback,
          message: feedback === "sensitive_text"
            ? "请删去房号、凭证、手牌或个人信息，再提交。"
            : "请选择反馈类别，说明最多 240 个字。",
        });
        return;
      }
      try {
        await store.append(feedback);
        response.status(201).json({ ok: true });
      } catch {
        response.status(503).json({ ok: false, code: "feedback_unavailable", message: "反馈暂时无法保存，请稍后再试。" });
      }
    },
  );
  router.use(invalidJson);
  return router;
}
