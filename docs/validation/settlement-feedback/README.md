# 留在结算页反馈

玩家刚看到一笔与老家算法不同的分数，想告诉开发者，又不想离开好友桌。另一位玩家只想看清字号并赶上下一局。这两个场景共用一个可选入口，不弹出评价请求。

## 复现与改动

在基线 `6f39a6e` 用 Chrome 568×320 进入[好友桌](before-friends.png)和[快速桌](before-match.png)，大厅可见「反馈体验」，四家结算完成后找不到反馈按钮。好友桌房主能续局、返回大厅、邀请或离开。只有一位非电脑玩家的快速桌可换桌或返回玩法选择。

现在四家结果齐全后，非教学结算标题旁出现「反馈」，沿用大厅表单。提交只包含类别和可选说明。保留隐私提醒和 240 字限制。提交中的按钮不可重复发送。请求失败保留输入，浏览器报告离线时不发送。若浏览器仍报告在线，玩家主动提交会尝试一次，连接失败时提示联网重试。两种情况都不排队补发。玩家主动关闭或进入下一局后不保留草稿。关闭弹窗会中止客户端尚未结束的请求，不能撤销服务端已经收到的反馈。

## 本地复测路径

| 场景 | 检查点 |
| --- | --- |
| 好友桌房主 | [Chrome 长辈版 568×320](friends-568.png)。前三家摘要、下一局和离开完整可见。连点提交只发一份，模拟 503 后原文仍在。主动重试一次返回成功，Esc 回到反馈按钮，仍可开下一局 |
| 好友桌牌友 | 只选类别不填文字。请求尚未完成时房主确认开局，双方退出结算，表单与焦点约束解除 |
| 快速桌 | [WebKit 长辈版 375×667](match-375.png)。[请求失败](retry-375.png)可见重试提示。浏览器后退关表单，未退出原桌，仍可返回玩法选择 |
| 三人快速桌 | 两人选择续局，一人留在旧结算。留看者的输入不因他人续局消失，可取消后返回玩法选择 |
| 本机练习 | 走完本机局，断网提交显示联网提示，没有新增后端请求或 WebSocket，关闭后可再练一局 |

好友与快速桌从本地 H5 进入，使用测试服务的结算场景缩短等待。本机练习使用原有测试时钟和机器人推进。结算反馈由 Playwright 拦截，未向生产发送测试数据。截图只含测试昵称和电脑玩家。实体手机、真实软键盘、读屏及真人体验仍待验证。

## 复测命令

在根目录构建后执行定向浏览器用例。Chrome 验证缓存重开，WebKit 验证 Service Worker 控制下的本机局。两项沿用各自的引擎限制。

在 CI 同版 Chromium 151 重现过断网后新开的缓存页仍报告在线，点击提交产生一次失败请求。测试在缓存重开和整局练习期间保持断网。提交前若页面仍报告在线，使用 Chromium 网络模拟对当前页面再次断网，确认 `navigator.onLine` 为假才点击。全过程保留原请求和 WebSocket 检查，另用快速桌请求中断覆盖浏览器报告在线的失败分支。

```sh
npm run build
PLAYWRIGHT_CHANNEL=chrome npx playwright test --reporter=line \
  tests/e2e/{responsive-release,cumulative-scoring,player-feedback,offline-practice,quick-matchmaking,replay-product}.spec.ts \
  --grep 'reopens offline|WebKit runs|replay keeps opted|keeps critical play|player-feedback|cumulative scoring|friend settlement exposes|practice replay rejects'
```

另用隔离的临时 Redis 设置 `ANALYTICS_TEST_REDIS_URL`，运行 `node --test server/dist/tests/http/feedback.test.js server/dist/tests/persistence/feedback-redis.test.js`，4 项通过，覆盖字段白名单、限流、存储失败、记录上限与过期。
