# 已部署的村美美后端 · Workbench 增量更新

本流程用于现有 Ubuntu 22.04 x86_64、PostgreSQL 16 和 `cunmeimei-api.service`。已知起点是 `0.25.0-gc8c148615bc5` 与迁移 048。执行前以生产只读诊断为准。更新包迁移至 055，应用继续使用当前数据库及 `/etc/cunmeimei/` 中的已有配置和密钥。运行期间会短暂停止 API。

## 1. 上传并核对现状

将候选目录中的 Linux `.tar.gz` 和对应的 `.sha256` 上传到同一目录。本地的 `diagnose.sh` 可独立上传，核对安装版本、数据库迁移、功能开关和腾讯地图实际响应。输出只包含可分享的状态，定位诊断使用襄阳市固定样本。

```bash
mkdir -p "$HOME/cunmeimei-update"
cd "$HOME/cunmeimei-update"
sudo bash ./diagnose.sh
```

检查 `installed`、`database`、`public_health`、`public_ready`、`public_geography` 和 `tencent_geography`。腾讯地图当前按 WebService 授权 IP 方式接入，应显示 `requestMode=unsigned`。供应商拒绝时按实际返回码核对出口 IP、控制台授权、配额或网络，ECS 公网地址和实际出站地址分别核对。签名模式仅在腾讯控制台确实开启时使用。 [腾讯位置服务错误码](https://lbs.qq.com/service/webService/webServiceGuide/status)

## 2. 校验、解压和更新

在 Workbench Bash 终端执行以下命令。更新时只从经过校验的候选包执行 `update --apply-migrations`。该命令先检查既有配置与迁移历史，再停止服务，备份数据库、现有配置、数据库凭据与私密文件，并核对备份校验和。成功后应用增量迁移，重启服务，并核对候选提交与目标迁移号。记录命令输出的 `Pre-update backup` 目录。

```bash
cd "$HOME/cunmeimei-update"
(
  set -euo pipefail
  shopt -s nullglob
  archives=(cunmeimei-production-*-linux-x64.tar.gz)
  [[ ${#archives[@]} -eq 1 ]]
  archive=${archives[0]}
  sha256sum --strict -c "$archive.sha256"
  staging=$(mktemp -d "$HOME/cunmeimei-stage.XXXXXX")
  tar -xzf "$archive" --no-same-owner --no-same-permissions -C "$staging"
  cd "$staging/${archive%.tar.gz}"
  sha256sum --strict -c SHA256SUMS
  sudo bash infrastructure/production/install.sh check
  sudo bash infrastructure/production/install.sh update --apply-migrations
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
  sudo bash infrastructure/production/diagnose.sh
  printf 'CUNMEIMEI_UPDATE_DIR=%s\n' "$PWD"
)
```

诊断输出中应当出现候选提交及 `055_promotion_review_responses.sql`，本机和公网就绪检查均通过。运行中已有域名、Nginx 站点和证书沿用当前部署。后台治理先在本机及授权测试入口验证，生产管理站部署属于独立切换。

## 3. 微信候选包和实际功能验收

使用同一候选目录下的 `miniprogram-release` 作为独立项目打开微信开发者工具。合法请求域名为 `https://api.dgqfl.xyz`。完成编译后，由具备本小程序权限的账号上传体验版。安卓和 iOS 各使用真实微信账号验证登录、协议确认、手机号授权、重登及账号数据隔离，并验证真实业务的发布、审核、展示和通知。

生产配置保持部署前的开关值。功能开放按以下实际证据决定。

| 功能 | 验收证据 |
|---|---|
| 微信 | 体验版实际取得微信凭据，两个账号分别登录，重登对应原账号并读到本人记录 |
| 手机验证码 | 阿里云短信账号、签名和模板具备实际授权，后端预检通过，体验账号真实收码与校验完成 |
| 发布与联系 | 微信服务范围获准，当前管理员可实际审核和处置，提交、重审、撤回、可见性和原单通知通过 |
| 襄阳定位 | ECS 直连腾讯解析成功，线上 API 返回襄阳市，用户可手动选区县；地图有经过核验的真实公开点位才显示 |
| 爱心传递 | 真实机构及项目核验完成，官方捐助地址、凭证、资金公示和监督链可核对；使用实际机构数据联调 |
| 积分、悼念、商家材料 | 真实可交付权益入库，悼念公开及证照处理分别按现有准入流程验收 |

### 阿里云短信启用与送达验收

在阿里云短信控制台确认资质 `3076000`、签名「东莞市石排青方睐软件中心」和模板「青方睐用户身份验证」`SMS_512583575` 状态可用。核对审核通过的正文用于手机注册登录、变量为 `code`，以及 RAM 用户 `qfl-sms-api` 的发送权限和允许来源 `8.156.72.144/32`。授权来源应与 ECS 实际访问阿里云 API 的出口 IP 一致。使用现有资源及 AccessKey；自有手机号码只在小程序输入。 [阿里云 SendSms](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms)

完成第二步的增量更新后，在 Workbench 进入更新命令返回的 `CUNMEIMEI_UPDATE_DIR`，运行以下命令。第一个命令在 TTY 隐藏录入两个 AccessKey 字段，验证配置并保存 root 专用备份，只重启 API 服务。验证码摘要密钥、手机号加密密钥及已有业务配置由脚本保留。记录输出的配置备份路径，AccessKey CSV 继续由管理员保管。

```bash
sudo bash infrastructure/production/install.sh configure-sms
sudo bash infrastructure/production/install.sh sms-status
sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
```

`sms-status` 应显示 `wechatAvailable: true` 和 `smsAvailable: true`。通过微信开发者工具上传候选体验版。测试者扫码后切到「手机注册登录」，阅读并确认当前协议，使用本人手机号请求一条验证码。应用的发送请求通过 ECS 调用 `dysmsapi.aliyuncs.com`。服务端默认全站每小时最多 120 次、24 小时最多 500 次、同时最多 12 个待投递请求。每个号码间隔至少 60 秒且 24 小时最多 5 次。来源 IP、安装标识和当前微信身份也分别限流。

```bash
sudo journalctl -u cunmeimei-api.service --since '10 minutes ago' --no-pager -o cat |
  awk '/^\{"event":"aliyun_sms_send"/'
```

用日志时间和 RequestId 或 BizId 在阿里云短信发送记录里核对受理及运营商送达状态，再记录本人手机的实际收码结果。控制台查询使用现有控制台登录账号，RAM 应用密钥保持发送权限。服务端记录的 `OK` 是阿里云受理结果，运营商回执和真机实际收码各自验收。日志仅包含状态、供应商代码和可关联的请求标识。没有明确受理结果时，先核对发送记录再请求新验证码。 [阿里云短信发送记录](https://help.aliyun.com/zh/sms/user-guide/query-sms-sending-records)

使用短信登录后，退出并用同一个微信账号快捷登录，确认仍能查看同一账号的本人资料与历史记录。用不同微信账号检查隔离，手机号已绑定时应提示使用原微信账号核对。确认正确验证码用过后失效、超过 5 分钟拒绝验证、发送失败有明确提示。账号内手机号验证与更换使用微信授权和原账号确认，登录模板用于手机注册登录。业务通知、营销短信及其他短信场景需另行核对审核用途。

如果真实短信发送、模板用途或账号验收不通过，执行以下命令关闭短信并验证微信入口。用户、会话和手机号绑定记录继续保留。配置启动或健康检查失败时，`configure-sms` 会恢复本次变更之前的配置。

```bash
sudo bash infrastructure/production/install.sh disable-sms
sudo bash infrastructure/production/install.sh sms-status
sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
```

## 4. 回滚与恢复

**数据库尚未迁移或目标旧版与数据库迁移一致时**，在第二步输出的解压目录运行：

```bash
sudo bash infrastructure/production/install.sh rollback 0.25.0-gc8c148615bc5
sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
```

**数据库已迁移且旧版不兼容时**，先在独立库恢复升级前备份。保持生产库、文件和现场日志用于核对。将下方备份目录改为更新输出中的实际路径。

```bash
CM_BACKUP='/var/backups/cunmeimei/backup-填写实际目录'
CM_DRILL="restore_drill_cm_$(date -u +%Y%m%d%H%M%S)"
sudo bash infrastructure/production/install.sh restore "$CM_BACKUP" "$CM_DRILL"
sudo -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$CM_DRILL" -c \
  'SELECT count(*) AS migrations, max(name) AS latest FROM schema_migrations'
```

隔离恢复要核对旧迁移、用户、管理员和业务记录。若升级后已经收到业务写入，先核对如何保留这些记录，再决定现场修复或切回。以下切换步骤适用于经确认可以恢复到备份时点的维护窗口，原生产数据库和附件目录会另存，便于核对升级后的新增数据。

```bash
(
  set -euo pipefail
  [[ "$CM_BACKUP" =~ ^/var/backups/cunmeimei/backup-[A-Za-z0-9-]+$ ]]
  [[ "$CM_DRILL" =~ ^restore_drill_cm_[0-9]{14}$ ]]
  old=$(sudo cat "$CM_BACKUP/release.txt")
  [[ "$old" == '0.25.0-gc8c148615bc5' ]]
  old_release="/srv/cunmeimei/releases/$old"
  sudo test -d "$old_release/backend/migrations"
  sudo cmp -s "$CM_BACKUP/api.env" /etc/cunmeimei/api.env
  sudo cmp -s "$CM_BACKUP/db-passwords" /etc/cunmeimei/db-passwords
  diff -u \
    <(sudo /opt/cunmeimei/node/bin/node -e 'const s=require(process.argv[1]);for(const x of s.manifest())process.stdout.write(x.name+"|"+x.checksum+"\n");' "$old_release/backend/src/schema-migrations.js") \
    <(sudo -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$CM_DRILL" -At -c 'SELECT name,checksum FROM schema_migrations ORDER BY name')
  stamp=$(date -u +%Y%m%d%H%M%S)
  parked_db="cunmeimei_after_$stamp"
  parked_private="/var/lib/cunmeimei/private.after-$stamp"
  private_stage=$(sudo mktemp -d /var/lib/cunmeimei/.rollback-private.XXXXXX)
  sudo tar -xzf "$CM_BACKUP/private.tar.gz" --no-same-owner --no-same-permissions -C "$private_stage"
  sudo test -d "$private_stage/private"
  sudo chown -R cunmeimei:cunmeimei "$private_stage/private"
  sudo test ! -e "$parked_private"
  printf '保留现库为 %s，保留当前私密目录为 %s\n' "$parked_db" "$parked_private"
  read -r -p '确认维护窗口和快照恢复，输入 SWITCH 继续 ' confirm
  [[ "$confirm" == SWITCH ]]
  sudo systemctl stop cunmeimei-api.service
  sudo -u postgres -- psql -X -v ON_ERROR_STOP=1 -d postgres <<SQL
BEGIN;
ALTER DATABASE cunmeimei RENAME TO $parked_db;
ALTER DATABASE $CM_DRILL RENAME TO cunmeimei;
COMMIT;
SQL
  sudo -u postgres -- psql -X -v ON_ERROR_STOP=1 -d cunmeimei \
    -c 'SET ROLE cunmeimei_migrate' -f infrastructure/postgres/production-role-grants.sql
  sudo mv -T /var/lib/cunmeimei/private "$parked_private"
  sudo mv -T "$private_stage/private" /var/lib/cunmeimei/private
  sudo bash infrastructure/production/install.sh rollback "$old"
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
)
```

中间步骤报错后先查明当前数据库名称、服务指向和附件路径。保留原数据库、备用数据库、附件及备份目录，供恢复或补齐数据。若配置已变更，`cmp` 会中止切换，应先人工核对差异和对应的密钥用途。恢复流程从独立数据库核对后切换，生产现场执行情况应另存验收记录。
