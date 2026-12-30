# 好友房让座版本的房间恢复与回退验证

2026-12-30，用仓库的 `node scripts/container-recovery-smoke.mjs` 和隔离 Redis 测试合成牌局。未使用生产数据。服务端源码树为 `4d8771ad1d09be6bd691d39731e1d4a8e3bddf86`，房间快照 schema 为 2，Redis 命名空间为 v1。

| 镜像 | 源提交 | 注册表摘要 | 本地配置 ID |
| --- | --- | --- | --- |
| 现网基线 | [6f39a6e](https://github.com/lin594/sise/actions/runs/51952427499) | `sha256:3ed5694c58fc381929ff86dbbb4a655d2b0f22220df359a42cc839c68a9b5d04` | `sha256:76c0f04ad0dbc0b8136257b1175dd2261dc8107d508aa49f58a38d527417e8c6` |
| 验证候选 | [8b580d5](https://github.com/lin594/sise/actions/runs/52752296028) | `sha256:2e98def75efccd2ab73b057b257d4e1becab614e4b9150c9912da5ceeeddc499` | `sha256:ef86a5614b45493fa9fd0b976bb43769b7e0cdd0ecc5ad6897173c45f288db23` |

两版镜像均为 linux/amd64，已核对 OCI revision。基线来自上次发布清单，与运行中的服务端镜像 ID 一致。候选来自已上传镜像但未生成发布清单的工作流，仅用于隔离验证。

[四组原始结果](recovery-4d8771ad1d09.json)覆盖声明及出牌两个阶段，每阶段均完成候选重启、基线升级到候选再回退。每次替换后原凭据均能恢复同一房间、座位和完整手牌。声明后继续进入出牌阶段，出牌时能提交合法弃牌。六次中间停机均正常退出并刷新快照。结果文件 SHA-256 为 `3b6e2f56a74c840d963f3b3f259a0f1898449c96fbda477aabbc7530239eda1c`。

复测时将 `RECOVERY_BASELINE_IMAGE` 和 `RECOVERY_TEST_IMAGE` 分别设为上表基线与待验镜像 ID，`RECOVERY_REDIS_IMAGE` 使用与现网匹配的隔离 Redis 镜像。此记录仅为当前源码树与指定基线的兼容性证据。正式部署前仍须核验新提交的发布清单并复测最终镜像。
