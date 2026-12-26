# 四色牌服务端升级和回退演练

服务端源码树为 `73637087d2ccdfd21cdaf27475b30890c375fa72`。生产基线为 `a1cb1d58420b2ab715f10d700b54ad0f4d1c9a33`，镜像 ID 为 `sha256:0cdd6e7afe18eb1a56fcf1bba48d45b5c0d5c1d1bc5479d0de597f7b3933a717`。隔离 Redis 使用与生产一致的 `sha256:9210b8dc25f122eb00e5572dcc7147c8e11fb1a08308b088e06c9d5dd2aa49d6`，仅写入合成测试牌局。

本机用仓库 server Dockerfile 和 node:22-bookworm-slim 构建 linux/amd64 验证镜像 `sha256:0956eb709877303552979c69edf7efe189cb3039ca8edce58825bce0ae2f661d`。正式发布另用 CI 的 Alpine 镜像。执行 `scripts/container-recovery-smoke.mjs`，在声明和出牌阶段分别测试候选重启与基线升级到候选再回退。四次均凭原凭据恢复房间、座位和完整手牌，能继续操作。六次中间停机均正常退出并刷新快照。房间 schema 为 2，Redis 命名空间为 v1。

[查看合成牌局的回放结果](recovery-73637087d2cc.json)。未用生产数据。部署前仍应复验实际发布镜像。
