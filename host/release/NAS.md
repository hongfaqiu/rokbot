# 在另一台电脑构建并导入低性能 NAS

适用于拥有原版资源且有权进行相应自用复制的管理员。完整 Host/Box 镜像含上游组件，不应上传公开仓库或作为 CI 附件发布。请遵守上游许可。

在 Linux amd64 Docker 主机上，检出与你的 NAS 部署一致的 RokBot 版本，并执行：

```bash
python3 host/release/build-docker.py
docker save -o rokbot-local.tar rokbot-host:local rokbot-box-input:7891cb0
sha256sum rokbot-local.tar > rokbot-local.tar.sha256
```

通过可信的局域网传输方式将归档及校验文件复制到自己的 NAS。在 NAS 上：

```bash
sha256sum -c rokbot-local.tar.sha256
docker load -i rokbot-local.tar
```

复制本版本的 `host/release/docker-compose.images.yml` 和 `host/release/.env.images.example` 到部署目录，并将后者命名为 `.env`。设置：

```dotenv
ROKBOT_HOST_IMAGE=rokbot-host:local
ROKBOT_BOX_IMAGE=rokbot-box-input:7891cb0
```

按实际网络与资源情况设置其余参数，然后执行：

```bash
docker compose -f docker-compose.images.yml config --quiet
docker compose -f docker-compose.images.yml up -d --pull never --no-build
docker compose -f docker-compose.images.yml ps
```

默认只监听回环地址；需要局域网访问时再修改监听地址，并通过防火墙限制访问。旧 CPU 的指令集、DSM 内核与 Docker 版本兼容性仍需在目标机器上验证。CI 的 amd64 构建成功不代表 J1900 等旧 CPU 已通过运行测试。更新前请备份持久化数据。
