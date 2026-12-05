# 村美美综合管理平台 064 功能与权限映射

基线 `26bb11d4005c / 062`。新增迁移 `063_platform_governance.sql` 和 `064_memorial_agreement.sql`。15 个一级模块保持扁平结构。六个新增工作区纳入本地浏览器验收，生产上线另行授权。

## 本轮六项管理能力

| 工作区 | 小程序落点 | API 与持久化 | 权限、结果及记录 |
|---|---|---|---|
| 运营管理 / 品牌配置 | 首页名称和图标，后台登录与侧栏 | `GET /api/v1/brand`、`GET /api/v1/brand/logo`、`/admin/api/governance/brand`、`platform_brand` | 个人超级管理员保存，版本防并发覆盖，写管理员审计。默认用项目现有透明蝴蝶图标，支持 19 KB 以下单帧 PNG、JPEG 或 WebP。 |
| 运营管理 / 协议管理 | 登录、关于小程序、发布须知及纪念馆资料处理说明 | `/api/v1/legal`、`/api/v1/publication-notice`、`/admin/api/governance/agreements`、`platform_legal_versions`、`login_consent_events`、`publication_confirmations`、`memorial_submissions` | 个人超级管理员核准并发布。历史版本只读，复制历史正文可再次发布。登录和新发布校验有效版本并留痕，管理员可按协议类型查看历史和确认次数。现有会话沿用原有效期，重新登录时确认新版。 |
| 审核管理 / 材料规则 | 普通及行业发布表单 | `/api/v1/material-rule`、`/admin/api/governance/materials`、`platform_material_rules`、`qualification_checks`、`industry_credentials` | 按行业、名称、分组和编号检索。可补充申请条件、材料及专项核验要求。创建、修改和审核按适用状态验证有效资质。现有行业准入、内容审核和线下材料授权规则继续适用。 |
| 消息管理 / 微信订阅 | 消息页主动订阅下一次审核或预约通知 | `/api/v1/me/notifications/wechat-subscription`、`/admin/api/governance/wechat`、`wechat_notice_grants`、`platform_wechat_policy`、`wechat_notice_deliveries` | 仅审核结果和预约动态，后台显示实际已配置模板并控制启停。外部模板 ID 与字段在服务端绑定。发送记录含微信返回码、时间与重试次数。仅微信明确拒绝令牌时刷新后重试一次。 |
| 数据统计 / 访问统计 | 31 个注册页面，隐私与显示提供单独开关 | `POST /api/v1/visits`、`GET /admin/api/governance/visits`、`platform_visit_events` | 统计权限可查 PV、按设备去重 UV、按账号去重活跃数、页面和浏览地区、期内首访次日留存。默认关闭，数据从启用后累积。按北京时间计算并分批清理约 400 日前数据。 |
| 系统管理 / 告警投递 | 后台运行状态与外部值班通知 | `/admin/api/governance/alerts`、`operational_alerts`、`platform_alert_policy`、`platform_alert_deliveries` | 个人超级管理员设置等级和启停，数据库记录首次触发和恢复。同状态更新去重，投递状态和返回码可查。飞书机器人固定域名，地址和签名密钥经服务器注入。 |

品牌、协议、材料与渠道变更经个人账号权限、CSRF 校验、版本校验及操作审计。配置读写和输出均由已有 API 入口处理。

## 小程序与后台业务覆盖

列出页面上的主要管理对象。涉及访客浏览、本人草稿、私人通信和授权的动作按最小权限办理。引用的 URL 以对应代码路由为准，状态和证据以下表的适用业务为范围。

| 页面 / 入口 | 后端服务与数据 | 管理工作区、权限 | 操作结果、通知及审计 |
|---|---|---|---|
| `pages/home/index` 首页 | `/api/v1/home`、`/api/v1/brand`，首页内容与品牌 | 运营管理，运营授权或个人超级管理员 | 排期及审核控制实际展示，品牌配置即时可读，相关管理操作留痕。 |
| `pages/discover/index` 发现 | 首页内容、公共信息聚合，`home_content` 等 | 运营、信息、社区，运营权限 | 推荐依原业务审核与可见性，可处理来源下架和纠错。 |
| `pages/publish/index` 发布 | `/api/v1/config`、分类合同与业务开关 | 地区与地图、审核，运营及个人超级管理员 | 公开准入、服务地区和受控状态由后端判定。 |
| `pages/messages/index` 消息 | 通知、联系申请、订阅，`user_notifications` 等 | 消息、举报，个人账号及相应系统和运营权限 | 业务结果回到原单，保留已读状态及订阅投递记录。 |
| `pages/me/index` 我的 | 账号、资料、隐私请求、统计偏好 | 用户管理，运营、资质及独立隐私权限 | 可处理数据权利、账号限制及注销，按业务权限查询关联记录和答复。 |
| `pages/regions/index` 选择地区 | 配置与地理服务，`service_regions` | 地图管理，运营授权 | 开放地区影响新办理和定位回退，保留历史。 |
| `pages/detail/index` 详情 | 公开原单、收藏、联系与举报 | 信息、社区和举报，运营授权 | 读取公开状态，处置及时反映到列表和搜索，原单操作有记录。 |
| `pages/booking/index` 服务预约 | 服务时段和预约提交，`booking_requests` | 服务管理，运营授权 | 结果和取消状态回原单，通知双方，保留办理历史。 |
| `pages/my-posts/index` 我的发布 | 本人发布和历史，`publications`、`publication_confirmations` | 信息、社区和审核，运营授权 | 支持适用状态重提和结束，审核答复及版本存档。 |
| `pages/my-bookings/index` 我的预约 | 本人及关联服务，`booking_requests` | 服务管理，运营授权 | 按状态查看、确认或取消，结果通知与历史保留。 |
| `pages/merchant/index` 商家入驻 | `merchant_applications`、线下核验、`verified_merchants` | 商家管理，运营与资质按职责 | 同一原单补交、核验、续期、撤销及恢复，材料和通知按权限读取。 |
| `pages/chat/index` 联系会话 | 联系及会话 API、举报证据 | 举报管理，按案授权 | 运营查阅授权证据及处置，双方查看会话及屏蔽状态。 |
| `pages/merchant-services/index` 商家服务 | 服务项目和审核，`service_catalog` | 服务与审核，运营授权 | 项目发布、暂停、重新提交及原单通知。 |
| `pages/merchant-bookings/index` 商家预约 | 商家预约和原服务，`booking_requests` | 服务管理，运营授权 | 名额、确认、取消、办理结果和站内通知。 |
| `pages/merchant-team/index` 门店成员 | 门店与角色，`merchant_members` | 商家管理，资质授权 | 店主按原业务授权和撤权，后台校验门店主体及经营资格。 |
| `pages/search/index` 搜索 | 公共搜索及分类、地区过滤 | 信息、社区及地图，运营授权 | 公开状态按同一业务来源控制，撤回和下架反映到搜索。 |
| `pages/categories/index` 分类 | 行业目录、服务配置、材料规则 | 地图、审核，运营或个人超级管理员 | 保持 27 个行业、83 个分组、418 项项目标识及历史引用。 |
| `pages/map/index` 地图 | 公共地图点位、区县、腾讯地图诊断 | 地图管理，运营授权 | 点位核验后展示，允许撤回、手选区县与供应商异常回退。 |
| `pages/publish-form/index` 发布表单 | 材料规则、须知、普通发布，`publications` 等 | 信息、社区与审核，运营或资质 | 核验材料、确认版本、提交审核，答复及版本留在原单。 |
| `pages/drafts/index` 草稿 | 本机恢复及账号草稿 | 已提交记录进入信息或行业目录 | 私人未提交数据按本人权限管理及导出。 |
| `pages/verification/index` 身份与资质 | 核验 API、`qualification_checks` 和经营资质 | 用户、商家、审核，资质授权 | 查验有效期、撤销与处理记录，按可读范围给出结果。 |
| `pages/information/index` 便民资讯 | 资讯及纠错，`home_content` 与举报记录 | 运营、举报，运营授权 | 发布、撤回、排期和纠错处置，信息按状态公示。 |
| `pages/commerce/index` 权益与推广 | 权益、积分、广告主体与业务档案 | 运营与商家，运营或资质 | 既有非现金积分、权益和推广审核，保持台账与操作历史。 |
| `pages/industry/index` 行业业务 | 行业原单、资质、回应、服务连接 | 运营、服务、审核，运营或资质 | 分类准入、材料和内容审核，同一原单变更并通知，关联服务继续独立核验。 |
| `pages/login/index` 登录 | 微信、短信、会话及确认记录 | 用户、消息、系统，按对应权限 | 同身份归并按原规则，验证码一次性，协议确认与会话写入。 |
| `pages/legal/index` 协议 | 实时用户协议、隐私政策、发布须知 | 运营与审核，个人超级管理员 | 版本留档、重新发布和用户确认汇总，业务同意以服务器版本为准。 |
| `pages/business/index` 办理 | 双方进度、争议和范围授权，`business_cases` | 服务、审核、举报，运营授权 | 状态转换、双方通知、原单及历史明细。 |
| `pages/memorial/index` 悼念 | 纪念馆、材料、成员、留言、举报 | 悼念专区，运营或资质 | 建馆与公开审批分别办理，个人授权和敏感材料按权限读取。 |
| `pages/reports/index` 举报反馈 | 举报、调查和申诉，多个业务举报表 | 举报管理，运营及专门证据权限 | 处置结果、答复和申诉回原链路，保留审计。 |
| `category-art/entry/index` 分类素材入口 | 行业目录和项目合同 | 地图、审核，运营及项目管理员权限 | 展示原分类及入口，业务准入由后端判定。 |
| `charity/index` 爱心传递 | 机构、项目、资金公示、援助、参与与监督 | 爱心传递，公益专门授权 | 机构审核、凭证公示和答复留在原单，开放时依外部核验。 |

## 验收分界

- 分类配置与活动数据分开。关闭或受控分类仍须执行其原有门禁。材料规则补充既有流程，存量已发布内容使用原审核和下架机制。
- 小程序报告、资料、业务状态和通知以原单为准。全工作区打开与专项动作验证分别记录。样本缺少记录的分支需要现场用合法业务样本补验。
- 本地回归覆盖适用状态和模拟供应商边界。后台生产 DNS/TLS、真实微信订阅和短信触达、飞书投递、真机和受控运营样本必须另行验收。
