# 生产环境配置

首次安装时，`install.sh` 在服务器终端询问真实的微信 AppID、AppSecret、运营主体、隐私联系邮箱、联系地址、联系电话、管理站 HTTPS 来源和服务区县。AppID 必须与 `RELEASE_MANIFEST.json` 中的 `wechat.appid` 一致。请从同一个小程序账号获取 AppSecret，并以体验版真机登录确认微信授权。管理站启用前可使用已规划的管理来源，后台可用性由独立域名与证书验收确认。区县默认使用襄阳市九个区县。

`/etc/cunmeimei/api.env` 和 `/etc/cunmeimei/db-passwords` 由 root 管理。前者供 systemd 读取，后者保存三个独立数据库角色的密码。手机号加密密钥在首次配置时生成。版本更新继续使用这些已有值。数据库配置和备份也包含敏感凭据，仅授权运维人员可以保存和读取。

初始发布和联系开关保持关闭。按实际取得的平台权限，使用 `sudoedit /etc/cunmeimei/api.env` 将对应的 `PLATFORM_PUBLISH_APPROVED` 和 `PLATFORM_CONTACT_APPROVED` 改为 `true`，然后核对健康状态。可选功能使用同一配置：

- 从迁移 057 起，在「管理后台 → 爱心传递 → 机构档案」登记机构全称、官网 HTTPS 源、资质及合作授权核验工单和有效期。随后在「项目与账本」关联机构编号，填写项目用途、分类、真实公示链接及项目核验工单。存量项目可关联与原公示名称及官网同源的档案。机构暂停或过期时，关联项目与公开账本暂停公示，内部原单可继续办理。管理员可导入机构脱敏对账数据，预览确认后公示收入及退款，另可登记支出与执行凭证。
- 首期只开放已核验项目和账本时，设置 `CHARITY_PUBLIC_DISCLOSURE=true`、`CHARITY_ENABLED=false`。需开放援助、志愿、投票、监督反馈等业务时，再根据真实协作能力启用 `CHARITY_ENABLED=true`。项目有经核验的官方捐助地址才登记，地址来源仍须列入 `CHARITY_FUNDRAISING_ORIGINS`。小程序复制机构官方链接，资金由机构管理。
- 定位解析使用服务器侧 `TENCENT_MAP_KEY`。腾讯 WebService Key 若启用了 SN 签名校验，同时在服务器配置 `TENCENT_MAP_SIGNING_KEY`。若采用 IP 校验，核对 ECS 实际出口 IP。重启后使用后台公开地图点位的襄阳定位诊断核对结果。
- 短信使用已开通的阿里云 RAM 用户。增量更新后，从 Workbench 运行 `sudo bash infrastructure/production/install.sh configure-sms`，在隐藏输入提示中录入 AccessKey ID 和 Secret。命令沿用已有的手机号加密密钥，首次启用时生成独立的验证码摘要密钥。现场确认及回滚步骤见《Workbench 增量更新》。
- 外部告警支持飞书自定义机器人。机器人应归属于获授权的值班群，优先启用签名校验。在 Workbench 执行 `sudoedit /etc/cunmeimei/api.env`，仅在该文件中填写 `PLATFORM_ALERT_FEISHU_WEBHOOK` 和启用签名时的 `PLATFORM_ALERT_FEISHU_SECRET`。保留已有文件权限。配置变更应备份并在维护窗口重载服务。随后在「系统管理 → 告警投递」核对渠道已配置，再由个人超级管理员选择最低等级并启用。外部消息仅含任务名、严重度和错误码。生产健康异常不应通过人为破坏服务来测试；先用受控隔离环境验证投递和恢复。
- 微信订阅提醒依赖迁移 056 和同一 AppID 下获准的**一次性**模板。分别对应审核结果和预约动态。申请使用一项短文字字段（微信返回的 `thingN` 或 `phraseN`），可加一个时间字段（`timeN` 或 `dateN`）。在 `/etc/cunmeimei/api.env` 用 `WECHAT_SUBSCRIBE_REVIEW_TEMPLATE_ID`、`WECHAT_SUBSCRIBE_REVIEW_STATUS_FIELD`、`WECHAT_SUBSCRIBE_REVIEW_TIME_FIELD` 填审核模板 ID 和实际字段键，预约对应 `WECHAT_SUBSCRIBE_BOOKING_TEMPLATE_ID`、`WECHAT_SUBSCRIBE_BOOKING_STATUS_FIELD`、`WECHAT_SUBSCRIBE_BOOKING_TIME_FIELD`。只配置已获准的主题，未使用的时间字段留空。使用体验版联调设 `WECHAT_SUBSCRIBE_STATE=trial`，正式发布改为 `formal`。配置核对前 `WECHAT_SUBSCRIBE_ENABLED=false`。开启后用户在「消息 → 通知」逐次授权，后台只处理授权后相应的业务通知。
- 爱心传递和公开纪念馆按各自的合作及准入达标后开启。

配置文件逐行写 `KEY="value"`。每个值占一行，含引号时使用 JSON 双引号转义格式。修改后检查生产参数并重启：

```bash
sudo /opt/cunmeimei/node/bin/node infrastructure/production/ops.js preflight \
  /srv/cunmeimei/current/backend /etc/cunmeimei/api.env /etc/cunmeimei/db-passwords
sudo systemctl restart cunmeimei-api
sudo bash infrastructure/production/install.sh healthcheck
```

微信密钥及数据库、短信、手机号加密凭据仅通过服务器受限文件交付。压缩包和体验版候选项目使用公开配置。
