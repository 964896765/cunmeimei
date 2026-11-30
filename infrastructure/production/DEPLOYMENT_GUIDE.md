# 村美美首次生产部署

在阿里云 Workbench 的 Ubuntu 终端运行 `mkdir -p ~/cunmeimei-delivery`。从本地 `dist/production/` 上传版本清单所列的 `cunmeimei-production-…-linux-x64.tar.gz` 和 `SHA256SUMS` 到该目录。每次操作使用只存放当前部署包和对应校验清单的目录，然后执行：

```bash
set -euo pipefail
cd ~/cunmeimei-delivery
archive=$(find . -maxdepth 1 -name 'cunmeimei-production-*-linux-x64.tar.gz' -printf '%f\n')
test "$(printf '%s\n' "$archive" | grep -c .)" -eq 1
awk -v file="$archive" '$2==file' SHA256SUMS | sha256sum --strict -c -
tar -xzf "$archive"
cd "${archive%.tar.gz}"
sha256sum --strict -c SHA256SUMS
sudo bash infrastructure/production/install.sh check
sudo bash infrastructure/production/install.sh install
```

安装需要 Ubuntu 22.04 x86_64、现有 Nginx 和 API 证书、可管理 systemd 的账户、访问 Node.js/npm/PostgreSQL 官方软件源的出站网络。安装器检查现有监听器并采用 PostgreSQL 16 集群。发现旧版本集群时，应先核对它的用途和迁移方案。Node.js 安装在 `/opt/cunmeimei`，版本及 SHA256 在版本清单中。

安装过程中填写 AppID、AppSecret、运营主体及联系资料。管理来源使用 `https://admin.dgqfl.xyz`。首个管理员密码通过终端隐藏输入。敏感配置说明见《ENV_CONFIGURATION.md》。

后端就绪并初始化管理员后，安装器切换指定的 API 预留配置并检查公网 API 与官网首页。运行以下命令核对：

```bash
sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
sudo systemctl status cunmeimei-api
sudo journalctl -u cunmeimei-api -n 40 --no-pager
```

管理员域名解析和证书准备好后，将证书和密钥配置到管理站 Nginx 模板中的路径，执行：

```bash
sudo bash infrastructure/production/install.sh deploy-admin
```

使用初始化的个人管理员账号登录 `https://admin.dgqfl.xyz/admin`，先替运营人员建立独立账号，再配置实际需要的审核权限。

在小程序后台把 `https://api.dgqfl.xyz` 配为合法请求域名。用微信开发者工具打开本地 `dist/production/miniprogram-release/`，编译并按该 AppID 的平台权限上传体验版。体验人员用手机微信扫码，依次确认首次登录、退出重登进入原账号、从收藏入口登录后返回原操作。

后续更新和数据库回滚使用《ROLLBACK_GUIDE.md》。遇到安装失败时执行 `check`、`healthcheck` 并查看服务日志，备用配置和数据备份在 `/var/backups/cunmeimei/`。
