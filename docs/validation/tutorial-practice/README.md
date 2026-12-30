# 从教学到第一局完整练习

2026-12-28 在隔离环境使用真实教学房和本机练习。测试数据来自临时浏览器与电脑玩家。没有改动教学发牌、判牌或计分。

## 为什么改

- 第一次来的玩家希望跟完一手就能练习完整牌局。保留「自己练一局」，无存档时不增加确认步骤。
- 中途离开的玩家希望先补课，再继续上次的牌。基线 `6f39a6e` 上，Chrome 568×320 实测从练习退出、完成教学、点「自己练一局」，结果恢复旧局。对比前后，局号相同，手牌实体 ID 数组也相同。大厅能区分续局，教学结算却没有说明，也没有直接开新局的选择。
- 新手想知道第三张、第四张绿马分别该点什么。原演练实际走抓、吃、碰、胡。两个入口共用可选的三道固定例题，保留熟手直接上桌的路径。

## 如何复测

| 玩家行为 | 可观察的结果 |
| --- | --- |
| 在两条路线分别答完原题，点「练吃碰开」 | 三张同色同字普通牌只能碰，手里三张接第四张在允许时开，同色车马炮在轮到自己时可以吃。选错有文字解释，可以重试或退出 |
| 有存档时完成教学，点「开始新局」 | 默认焦点在取消，Tab 和 Shift+Tab 都留在确认框里。Esc 后焦点回到开局按钮，旧局号和手牌不变 |
| 点「继续上次练习」，或确认放弃 | 继续时局号、手牌不变。确认放弃后新局号与原局不同 |
| 确认期间模拟另一页换局 | 提示进度已变化，保留替换后的存档 |
| 教学结算前后破坏存档中的牌堆 | 点继续后明确提示恢复失败，焦点回到大厅练习入口，玩家可主动重新发牌 |

## 浏览器与人工验收

本地用 Playwright 单进程运行 Chrome 和 WebKit。长辈版触屏模拟为 375×667 旋转竖屏和 568×320 矮横屏。原有教学还覆盖 1280×800 桌面、无存储、刷新恢复和创建教学房失败重试。WebKit 原有的断网缓存导航测试按仓库条件跳过，此项由 Chrome 验证。

真机触控、实体读屏、旧存档在不同系统容器间的实际表现和真人是否理解三道题仍需按 [#74](https://github.com/lin594/sise/issues/74) 验收。建议邀请初学者不看提示先说出三手牌的区别，再让其自行找回上次练习，记录误点与需要口头帮助的步骤。

## 长辈版截图

| 视口 | 操作 |
| --- | --- |
| Chrome 568×320 | [三同碰](peng-568.png) · [教学结束时选择续局或新局](choice-568.png) |
| WebKit 375×667 | [四同且允许时开](kai-375.png) |
| Chrome 375×667 | [确认框内从取消按 Shift+Tab 移动焦点](confirm-375.png) |

## 本地复测记录

- 服务端定向运行 actions、offline-practice-session、tutorial 和 declared-kans 四组测试，60 项通过。
- 首轮跨浏览器回归 27 项通过，1 项按已有条件跳过。将损坏存档测试延伸至教学结算入口并固定截图使用的测试昵称后，在两种浏览器复跑 6 项，全部通过。
- 客户端类型检查与打包、文档链接与生成文件检查均通过。按 CI 使用官方 npm 注册表审计根目录与前后端生产依赖，三项均报告零漏洞。覆盖清单核对保留 421 个基线契约，收集数不代表已在本机执行完整 CI。

在各端已构建的情况下，用以下命令从项目根目录复测。

```sh
node --test --test-concurrency=1 server/dist/tests/{rules/actions,rules/offline-practice-session,rooms/tutorial,rooms/declared-kans}.test.js
PLAYWRIGHT_CHANNEL=chrome npx playwright test tests/e2e/tutorial.spec.ts tests/e2e/offline-action-presentation.spec.ts tests/e2e/offline-practice.spec.ts --grep 'tutorial|optional meld|players can try|leaving during|invalid and replaced|offline refresh' --reporter=line
```
