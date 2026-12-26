import { randomUUID } from "node:crypto";
import { createClient } from "redis";

export interface Feedback {
  category: string;
  message: string;
}

export interface FeedbackStore {
  append(feedback: Feedback): Promise<void>;
  close?(): void;
}

const retentionSeconds = 30 * 24 * 60 * 60;
const entryLimit = 500;
export const FEEDBACK_REDIS_PREFIX = "sise:feedback:{v1}:";

export class InMemoryFeedbackStore implements FeedbackStore {
  private entries: Array<{ feedback: Feedback; expiresAt: number }> = [];

  constructor(private now = Date.now) {}

  async append(feedback: Feedback): Promise<void> {
    const now = this.now();
    this.entries = this.entries.filter(({ expiresAt }) => expiresAt > now).slice(0, entryLimit - 1);
    this.entries.unshift({ feedback: { ...feedback }, expiresAt: now + retentionSeconds * 1000 });
  }
}

// Each record expires independently. The index caps retained records and loses
// its remaining (empty) references after the most recent record expires.
const appendFeedbackScript = `
local limit = tonumber(ARGV[3])
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('LPUSH', KEYS[2], KEYS[1])
for _, key in ipairs(redis.call('LRANGE', KEYS[2], limit, -1)) do
  redis.call('DEL', key)
end
redis.call('LTRIM', KEYS[2], 0, limit - 1)
redis.call('EXPIRE', KEYS[2], ARGV[2])
return 1
`;

export class RedisFeedbackStore implements FeedbackStore {
  private readonly client;
  private connecting: Promise<unknown> | undefined;

  constructor(
    url: string,
    private readonly prefix = FEEDBACK_REDIS_PREFIX,
    private readonly ttl = retentionSeconds,
    private readonly maxEntries = entryLimit,
    private readonly timeoutMs = 1000,
  ) {
    this.client = createClient({
      url,
      disableOfflineQueue: true,
      socket: { connectTimeout: timeoutMs, reconnectStrategy: false },
    });
    this.client.on("error", () => {});
  }

  async append(feedback: Feedback): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.write(feedback),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("feedback storage timeout")), this.timeoutMs);
        }),
      ]);
    } catch {
      this.close();
      throw new Error("feedback storage unavailable");
    } finally {
      clearTimeout(timer);
    }
  }

  private async write(feedback: Feedback): Promise<void> {
    if (!this.client.isReady) {
      this.connecting ??= this.client.connect().finally(() => { this.connecting = undefined; });
      await this.connecting;
    }
    await this.client.eval(appendFeedbackScript, {
      keys: [`${this.prefix}entry:${randomUUID()}`, `${this.prefix}recent`],
      arguments: [JSON.stringify(feedback), String(this.ttl), String(this.maxEntries)],
    });
  }

  close(): void {
    if (this.client.isOpen) this.client.destroy();
  }
}

export function createFeedbackStore(redisUrl: string | undefined, production: boolean): FeedbackStore {
  if (redisUrl) {
    try {
      return new RedisFeedbackStore(redisUrl);
    } catch {
      // A misconfigured feedback store must still allow the game server to boot.
    }
  } else if (!production) {
    return new InMemoryFeedbackStore();
  }
  return { async append() { throw new Error("feedback storage unavailable"); } };
}
