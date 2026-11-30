# 教学路线版本的牌局恢复验证

2026 年 12 月 1 日，生产集群 `taju-yl` 的 `sise/server` Pod 运行镜像 `sha256:495855cca60f4ccf48e0c03921bd9cb4830c3d88a40f48340c64ec37916c6368`，其 OCI revision 为 `679804b89dcdcf27e630c7e2e2da1fc41fbc5b79`。生产 Redis 镜像为 `sha256:9210b8dc25f122eb00e5572dcc7147c8e11fb1a08308b088e06c9d5dd2aa49d6`。本机 OrbStack 按这两个镜像 ID 启动了独立测试实例。

候选提交 `cfc21832afa1586f278f6086931783825b818d97` 的 `server/src` 树为 `83ae590efad4f4fcd215ef5bfae6c2691d437624`。本机使用仓库的 server Dockerfile 和 `node:22-bookworm-slim` 构建 linux/amd64 候选镜像 `sha256:a29e7cb57d6fbcbd58bfda05c2cfed3abf0a208126442218c2f46912d746e0a0`。正式发布工作流另用 `node:22-alpine` 构建。

运行 `node scripts/container-recovery-smoke.mjs` 时，测试使用上述精确镜像、临时 Docker 网络和只向本机开放的随机端口。测试在声明、出牌两个阶段分别验证候选重启及「生产基线 → 候选 → 生产基线」回退。四个合成牌局均凭原凭据找回同一房间、座位和完整手牌。声明阶段继续到出牌阶段，出牌阶段成功提交了恢复后的合法弃牌。六次记录的容器停止均以状态码 0 退出并刷新快照。快照 schema 为 2，Redis 键使用 v1 命名空间。[查看四次运行的镜像 ID、手牌哈希与停止结果](current-baseline-recovery.json)。
