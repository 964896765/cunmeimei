# 村美美生产统一升级与现场验收

交付版本 `@RELEASE_ID@`。适用 Ubuntu 22.04 x86_64、PostgreSQL 16、现有 `cunmeimei-api.service` 及 `https://api.dgqfl.xyz`。已部署基线为 `0.25.0-gfeda79290de7` / 055，以本次只读诊断为准。预期迁移为 `@LATEST_MIGRATION@`。升级期间 API 会短暂停止。

## 1. 创建上传目录

在 Workbench 用同一个 Linux 用户执行。将交付目录中的 **`@ARCHIVE_NAME@`** 和 **`@ARCHIVE_NAME@.sha256`** 上传到输出的目录。

```bash
umask 077
mkdir -p "$HOME/cunmeimei-update/@RELEASE_ID@"
cd "$HOME/cunmeimei-update/@RELEASE_ID@"
pwd -P
```

## 2. 校验、解压和检查当前生产

```bash
(
  set -euo pipefail
  umask 077
  cd "$HOME/cunmeimei-update/@RELEASE_ID@"
  sha256sum --strict -c @ARCHIVE_NAME@.sha256
  test ! -e "@ARCHIVE_FOLDER@"
  test ! -L "@ARCHIVE_FOLDER@"
  tar -xzf @ARCHIVE_NAME@ --no-same-owner --no-same-permissions
  cd @ARCHIVE_FOLDER@
  sha256sum --strict -c SHA256SUMS
  sudo bash infrastructure/production/install.sh check
  sudo bash infrastructure/production/diagnose.sh | tee ../before-update.log
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
)
```

检查 `installed`、`database`、`configuration` 和 `public_ready`。如现网版本不同，先核对版本及迁移历史。可执行 `sudo bash infrastructure/production/install.sh backup-status` 获取最近备份的完整性和时间。第 3 节更新会另建并验证升级前备份，独立恢复演练见第 8 节。定位异常按第 4 节处理。诊断输出包含公开接口和脱敏状态。

## 3. 备份、增量迁移与 API 更新

```bash
(
  set -euo pipefail
  umask 077
  cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
  sha256sum --strict -c SHA256SUMS
  sudo bash infrastructure/production/install.sh update --apply-migrations 2>&1 | tee -a ../update.log
  sudo systemctl is-active cunmeimei-api.service
  sudo systemctl show cunmeimei-api.service --no-pager --property=ActiveState,SubState,MainPID,ActiveEnterTimestamp
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
  sudo bash infrastructure/production/diagnose.sh | tee ../after-update.log
  curl -fsS --max-time 12 https://api.dgqfl.xyz/api/v1/health |
    /opt/cunmeimei/node/bin/node -e 'const x=JSON.parse(require("node:fs").readFileSync(0,"utf8"));if(x.releaseId!==process.argv[1]||x.ok!==true)process.exit(1);console.log(x.releaseId)' @RELEASE_ID@
  curl -fsS --max-time 12 https://api.dgqfl.xyz/api/v1/ready |
    /opt/cunmeimei/node/bin/node -e 'const x=JSON.parse(require("node:fs").readFileSync(0,"utf8"));if(x.migration!==process.argv[1]||x.ready!==true)process.exit(1);console.log(x.migration)' @LATEST_MIGRATION@
)
```

`update --apply-migrations` 在应用迁移前自动暂停 API、备份数据库、现有配置及业务附件并校验备份。备份目录由 `Pre-update backup:` 输出，保存在 `update.log`。既有数据库、管理员、官网、HTTPS 证书及密钥沿用原配置。使用本步骤即可，无需另做首次安装或重复运行一轮停机备份。

## 4. 腾讯地图 502 排查

```bash
cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
sudo bash infrastructure/production/diagnose.sh
```

核对 `public_geography`、`tencent_geography`、`geocoder_journal`。日志包含响应阶段、HTTP 状态及腾讯返回码。检查腾讯位置服务控制台中 Key 的 WebService 权限、授权方式、ECS 实际出口 IP 与配额。当前采用 IP 授权，期望诊断为 `requestMode=unsigned`，授权目标为 `8.156.72.144`，以实际出口核对结果为准。只有控制台确认为签名模式时才填写签名串。

若确需更正地图参数，从解压目录运行下列工具。输入受终端隐藏，配置变更会备份。API 或襄阳固定样本检查失败时自动恢复原配置。已有参数可用时，直接执行 `map-status`。

```bash
cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
sudo bash infrastructure/production/install.sh configure-map
sudo bash infrastructure/production/install.sh map-status
sudo bash infrastructure/production/diagnose.sh
```

通过时，线上逆地址应返回襄阳市、`cityCode=420600`。拒绝定位、供应商异常和暂无公开点位时，分别验证手选区县、按区县列表浏览及真实空态。 [腾讯位置服务错误码](https://lbs.qq.com/service/webService/webServiceGuide/status)

## 5. 管理后台验证与发布

`admin.dgqfl.xyz` 已解析到 `8.156.72.144`。2026-12-07 公网检查中，管理首页、CSS 和登录配置接口均返回 `503 Management platform is under maintenance.`。先在 ECS 定位实际生效的维护站点，现有解析无需重建。

管理站证书须覆盖 `admin.dgqfl.xyz`，在所用签发机构完成域名验证后，将完整证书链和私钥安全上传至文中路径。证书私钥仅由服务器管理员读取。可先在 Workbench 检查解析与当前 Nginx 配置。

```bash
cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
sudo bash infrastructure/production/install.sh admin-diagnose
```

`Admin virtual host` 和 `Admin reservation response` 会显示匹配的配置文件路径，`Local admin login mode` 用于核对 API 回环代理目标。维护配置仍生效时，由服务器管理员核对对应文件是否仅服务管理域名，并在切换窗口备份后停用该维护站点。若文件还包含官网或 API，先核对并只移除管理域名对应的维护 `server` 块。重试前执行 `sudo nginx -t`。诊断命令仅输出文件路径、状态与当前版本。

确认解析返回本机公网地址且证书有效后，执行以下命令。脚本检查现有管理站配置，更新同一版本的后台静态资源，切换失败时还原管理站配置和此前静态版本。官网与 API 站点沿用现有站点配置和证书。

```bash
(
  set -euo pipefail
  cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
  sudo openssl x509 -in /etc/nginx/ssl/admin.dgqfl.xyz/admin.dgqfl.xyz_bundle.pem -noout -checkend 0
  sudo openssl x509 -in /etc/nginx/ssl/admin.dgqfl.xyz/admin.dgqfl.xyz_bundle.pem -noout -checkhost admin.dgqfl.xyz
  sudo bash infrastructure/production/install.sh deploy-admin
  sudo bash infrastructure/production/install.sh admin-status
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
)
```

在浏览器打开 `https://admin.dgqfl.xyz/admin`，用既有个人管理员登录。核对首页平台总览的真实数据，分别进入信息、社区、商家、服务预约、公益、悼念、地图、消息、举报和系统管理。用受限角色验证目录和接口权限，再按第 7 节用真机核对原单、审核和通知。缺少管理域名或证书时停在本节前，外部服务配置沿用现有授权。

`admin-status` 对比公网 HTML、样式、脚本和品牌图片的实际字节与当前后台目录，并检查后台目录与 API 版本一致。换版后的新文档按文件摘要请求样式和脚本，避免复用上一版浏览器缓存。

## 6. 验收既有短信接入

生产短信已配置。先在阿里云控制台核对现有资质 `3076000`、签名「东莞市石排青方睐软件中心」、模板 `SMS_512583575` 的状态和用途。核对变量 `code`、RAM 用户 `qfl-sms-api` 的发送权限及 ECS 出口授权。在现有配置下执行只读检查：

```bash
(
  set -euo pipefail
  cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
  sudo bash infrastructure/production/install.sh sms-status
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
)
```

`sms-status` 应显示短信和微信可用。安卓版和 iOS 版均须扫码，在「手机注册登录」用本人号码验证收到六位验证码、五分钟过期、一次性使用及手机号冲突处理。同一微信身份用两种方式登录应进入同一账号。确需轮换 AccessKey 时，另行安排维护窗口，执行 `sudo bash infrastructure/production/install.sh configure-sms` 并仅在 Workbench 隐藏提示输入。

```bash
sudo journalctl -u cunmeimei-api.service --since '10 minutes ago' --no-pager -o cat |
  awk '/^\{"event":"aliyun_sms_send"/'
```

按时间和 RequestId 或 BizId 核对阿里云受理、运营商回执、手机实际收码三项。若确认短信存在持续故障且需暂停入口，可以执行以下命令，已有绑定记录和账户保留。 [阿里云短信发送记录](https://help.aliyun.com/zh/sms/user-guide/query-sms-sending-records)

```bash
(
  set -euo pipefail
  cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
  sudo bash infrastructure/production/install.sh disable-sms
  sudo bash infrastructure/production/install.sh sms-status
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
)
```

## 7. 双端真机及生产验收

在微信开发者工具打开同版本的 `miniprogram-release`，确认 AppID 和合法请求、下载域名，上传**体验版**。核对微信公众平台用户隐私保护指引、定位、手机号权限及开放业务服务类目。以下四列各自记录，既有线上服务可用与新版上线验收分别记录。

| 业务 | 代码已完成 | 生产已部署 | 外部服务已配置 | 真实业务已验证 |
|---|---|---|---|---|
| 微信登录、隐私协议 | 微信快捷登录、真实会话、协议版本和授权接口已实现 | 核对公网版本及 `privacy-1.8-20261205` | 核对 AppID、微信合法域名和隐私指引 | Android/iOS 完成授权、登录、退出重登、两账号隔离、恢复登录前操作 |
| 手机验证码登录 | 六位随机码、五分钟失效、一次校验和限流已实现 | ECS 更新后核对 `sms-status` | 核对签名、模板、RAM 发送权限和出口 | Android/iOS 实际收码登录，与同微信快捷登录对应同一账号 |
| 发布与社区业务 | 发布、审核、撤回、通知、草稿及新版社区流程已实现 | 核对发布清单中的迁移版本和发布开关 | 核对微信业务类目、治理权限 | 真账号提交普通及社区项目，管理员审核，另一账号可见，撤回后搜索与详情同步，通知回原单 |
| 腾讯地图 | 服务端逆解析及手选区县回退已实现 | 核对 ECS 诊断与公网 API | 实测 Key、WebService 权限、实际出口和配额 | Android/iOS 验证同意和拒绝定位、公开点位与区县列表 |
| 爱心传递 | 已核验项目及账本支持只读开放，参与和公示可分别控制 | 核对配置 `CHARITY_PUBLIC_DISCLOSURE` 与 `CHARITY_ENABLED` | 机构、项目核验、脱敏凭证来自真实合作方 | 项目与账本一致，暂停公示后下线，参与入口在只读模式关闭 |
| 商家与行业资质 | 工单材料核验、原单通知、受理及服务目录联动已实现 | 核对后台与小程序同版本，生产执照上传继续关闭 | 核对线下材料受理渠道、管理员范围 | 实办一单入驻及资质，通过后发布服务，撤销后停止新预约，历史记录仍可查 |
| 管理后台 | 个人管理员、业务审核、权限及审计已实现 | 执行 `admin-status` 并确认后台与 API 同版 | 核对管理域名、证书、个人账户和权限 | 正式管理员实办内容、资质及举报，核对原单、通知和日志 |

联调先用受控账号完成。对尚未验证的发布、联系、公益参与及其他可选业务沿用关闭状态。已有自动化均使用隔离数据。正式开放按每项真实验收结果决定。

### 启用内部维护进程

待本章升级及域名验收通过，并获准启用运维计时器后，在已校验的解压目录执行。计时器每分钟检查后端进程，每 30 分钟采集运维快照。完整备份由个人超级管理员在维护窗口发起。

```bash
cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
sudo bash infrastructure/production/install.sh enable-operations-worker
systemctl is-active cunmeimei-operations.timer
systemctl list-timers cunmeimei-operations.timer --no-pager
```

随后打开「系统管理 → 系统状态 → 备份与恢复演练」。按权限验收采集、校验和隔离恢复，确认状态和结果可追溯。紧急停止维护队列时，在授权窗口停用计时器，并先核对已有任务状态。

### 最终管理平台专项验收

- 在「运营管理」检查登录页和小程序首页蝴蝶标识、品牌名称和当前协议版本。由运营负责人核对协议内容及用途。用受控账号登录或提交业务，核对实际确认版本与审计。
- 在「审核管理 → 材料规则」通过项目名称定位分类。在授权测试范围内验证配置、资格不足时拒绝、核验完成后受理及原审核通知。
- 在「消息管理 → 微信订阅」核对真实模板、用户主动订阅、办理后微信收件、失败记录和站内通知回原单。模板和字段填写规则见 `ENV_CONFIGURATION.md`。
- 在 Android 与 iOS 分别打开「我的 → 隐私与显示」，核对访问统计默认关闭。开启后浏览页面，按统计日期核对 PV、UV 和活跃账号，关闭后再次核对。新装系统无历史流量。
- 在「系统管理 → 系统告警」检查告警、确认、处理记录和恢复。用隔离环境触发告警，核对首页、管理员通知和告警详情使用同一记录。

## 8. 更新失败及回滚

具有系统状态权限的管理员可从后台查看应用数据盘、证书和最新备份校验时间。由授权运维人员在解压目录执行以下命令生成脱敏快照。命令核验备份及证书，并从本机 HTTPS 执行指定站点探测。仅写入脱敏采样结果，无需重启服务。

```bash
sudo bash infrastructure/production/install.sh operations-snapshot
```


检查管理后台「系统管理 → 系统状态」中的采样时间。应用进程会根据最近 15 分钟的实际 API 错误生成维护告警。Nginx、备份和证书读自上次运维快照，超过 36 小时显示已过期。恢复演练完成后重新生成快照。若需定时采集，可由值班人员在既有运维调度中每日运行上述固定命令，避免在备份高峰重复读取归档。第三方真实触达仍走第 7 节现场验收。

平台配置部署后由个人超级管理员进入「运营管理 → 平台配置」。修改先记录原版本和原因，保存后核验小程序配置及业务结果。遇到配置问题，在历史列表恢复指定版本，平台会生成新的审计版本。该恢复只涉及平台业务参数，数据库恢复按下一节执行。

**数据库迁移仍兼容旧版时**，更新工具会尝试恢复旧程序。手动回滚从备份读取原版本，避免猜测版本号。若迁移已经改变，回滚工具会拒绝不兼容的切换。

```bash
(
  set -euo pipefail
  cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
  backup=$(sed -n 's/^.*\[cunmeimei\] Pre-update backup: //p' ../update.log | tail -n 1)
  [[ "$backup" =~ ^/var/backups/cunmeimei/backup-[A-Za-z0-9-]+$ ]]
  old=$(sudo cat "$backup/release.txt")
  [[ "$old" =~ ^[0-9]+\.[0-9]+\.[0-9]+-g[0-9a-f]{12}$ ]]
  sudo bash infrastructure/production/install.sh rollback "$old"
  sudo bash infrastructure/production/install.sh healthcheck https://api.dgqfl.xyz
)
```

**若新迁移已生效且旧程序不兼容**，保留生产库和业务文件。将升级前备份还原到新库做隔离核对，再决定继续修复新版或安排单独的生产恢复窗口。恢复操作仅写入新库和隔离文件目录。

```bash
(
  set -euo pipefail
  cd "$HOME/cunmeimei-update/@RELEASE_ID@/@ARCHIVE_FOLDER@"
  backup=$(sed -n 's/^.*\[cunmeimei\] Pre-update backup: //p' ../update.log | tail -n 1)
  [[ "$backup" =~ ^/var/backups/cunmeimei/backup-[A-Za-z0-9-]+$ ]]
  drill="restore_drill_cm_$(date -u +%Y%m%d%H%M%S)"
  sudo bash infrastructure/production/install.sh restore "$backup" "$drill"
  sudo -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$drill" -c \
    'SELECT count(*) AS migrations, max(name) AS latest FROM schema_migrations'
)
```

如果失败发生在生成备份之前，`update.log` 中没有备份路径，应先查失败原因和服务状态。生产期间已经产生的新业务写入，要在人工恢复前核对及保留。恢复后重新检查公网 API、数据库、管理后台及各业务开关。
