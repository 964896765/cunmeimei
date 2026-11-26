# 村美美管理后台

管理后台可以独立部署在管理域名。现有运营、资质、隐私和举报页面共用同一套后台源码，由构建脚本生成静态站点。页面通过同域的 `/admin/api/` 调用现有 Node.js 和 PostgreSQL 服务。

## 本地验收

在项目根目录运行 `npm ci --prefix backend` 和 `npm run build --prefix apps/admin`。构建输出在 `apps/admin/dist`。本地启动 API 后可在 `http://127.0.0.1:3101/admin` 打开同一套页面。

在独立测试库应用迁移后，使用 `PERSONAL_ADMIN_ACCOUNTS=true` 验收个人账号。将初始密码通过标准输入传给 `npm run admin:bootstrap --prefix backend -- <账号名> <显示姓名>`，并通过环境提供测试库 `DATABASE_URL`。初始账号创建一次，后续账号由超级管理员在网页创建、授权或停用。保存管理账号需要再次输入当前超级管理员密码。

## 独立部署

管理域名配置参考 `infrastructure/nginx/dgqfl-admin.conf.example`。静态目录、TLS 证书和 API 上游端口需要与部署环境一致。API 的 `ADMIN_ORIGIN` 必须等于管理站 HTTPS 源，反向代理应覆盖 `Host` 和 `X-Real-IP`。生产环境使用个人管理员账号，API 启动前需通过 `npm run preflight --prefix backend` 与迁移校验。

上线验收包括运营和核验账号的权限边界、启停后旧会话失效、审核写请求的 CSRF 校验和个人审计。先在隔离环境验证新增迁移和备份恢复。

数据库权限参见 `infrastructure/postgres/production-role-grants.sql`。迁移使用数据库所有者账号，API 使用运行账号，备份使用只读账号。三个账号各用独立凭据，生产秘密通过服务环境注入。
