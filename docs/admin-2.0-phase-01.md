# 青方睐村美美 Admin 2.0 · 第一阶段审计与实施计划

审计日期 2026-12-03（北京时间）。开发分支 `admin/v2-audit`，本地应用基线 `c3ebc38`。GitHub 公开仓库 `964896765/cunmeimei` 的 `main` 为 `fc1999f9`，是本地基线的祖先，本地领先 19 个提交。现有最新本地打包基线为 `70e19f2`，早于工作区源码。上线时必须分别核对 GitHub、打包源码、线上程序、数据库和微信包，不能仅凭相同的版本号判定一致。

## 一、审计结论

- 现有后台已有 16 个工作区、4 组平铺导航、21 类统一待办和 51 条带方法的后台权限规则。商家原单、举报、隐私、资质、公益和悼念已具备不同程度的历史、通知或核验链路，可继续使用。
- 工作台四项统计直接来自数据库。统计查询使用全库计数，无日期、区域、身份来源和测试标记筛选，缺少趋势来源与业务口径。现有待办是各模块状态实时汇总，缺少统一已办视图和处理时限，公益及悼念待办未纳入。
- 现有后台的操作日志页面展示 `trust_actions`。`admin_audit_events` 另存访问和多模块操作，但后台没有统一查询。访问记录中的 `authorized` 表示权限检查通过，业务是否成功需要单独核对。多条业务审计路径只记录角色，无法直接追溯到个人管理员。
- 本地数据库只读核查为 PostgreSQL 16.15，记录了 55 项迁移，末项为 `055_promotion_review_responses.sql`。结构包含 92 张表、3 个视图、228 个索引和 143 个外键。生产实际迁移号待从部署清单及服务器核对。
- 分类合同源码为 `2.0-audit`，27 行业、83 分组、418 个唯一项目 ID。历史清单 43 个映射的 ID 均能解析，40 项使用现行居民模板，其余业务按现有路由与准入处理。后台已有查看能力，尚无可搜索的三级目录及可审计的展示配置。

## 二、现有功能、接口、数据及升级位置

表内接口路径以 `/admin/api/` 开头。运营、核验、隐私、证据、公益分别指 `operations`、`qualification`、`privacy`、`evidence`、`charity`。登录、允许访问某条路由及具体操作权限由不同层校验，完整方法和路由模式见附录。

| 新管理中心 | 当前入口与真实能力 | 管理接口与权限 | 持久化与联动 | 差距与处理 |
|---|---|---|---|---|
| 运营工作台 | 工作台，4 项总数、待办分布、21 类按优先级排序、详情处理 | `stats`、`queue`、`workbench` 按会话与任务类型控制，`operations/health` 需要运营 | `pg-repository.js` 直接统计，`review-workbench.js` 汇总业务状态 | 增加有口径的区间统计、范围筛选、只读健康、公益及悼念待办、时限和已办记录 |
| 内容运营 | 内容审核、服务审核、发布确认档案、评论、紧急下架 | `queue`、`review`、`review-service`、`publication-records/{id}`、`comments`、`emergency-remove` | `publications`、`publication_confirmations`、`service_catalog`；审核结果与公开条件、通知相连 | 提供可查历史的信息管理和组合筛选，补齐旧审核入口版本约束和结果追踪 |
| 内容运营 | 首页与资讯、轮播、公告、资讯纠错、广告主核验 | `home-content`、`home-reports`、`home-cities`、`home-targets`；广告主决策须核验 | `home_content`、`home_content_reports`、`advertisers`；公开展示需审核及有效期 | 复用现有素材、排期和回复接口，将运营配置与主体核验拆成二级入口 |
| 商家管理 | 商家入驻，按编号或门店名称和状态查找，原单审核与历史 | `merchant-applications` 列表和原单为运营或核验，`review` 为运营，`approve-merchant` 和 `licenses/{id}` 为核验 | `merchant_applications`、`merchant_offline_evidence`、`verified_merchants` 与 `merchant_members`；消息回原申请 | 保留初审、补材料、退回、核验通过。补独立商家档案，联查资质、服务和经营状态 |
| 商家管理 | 资质核验、房源授权、行业专项主体核验、商家续核/撤销/恢复 | `trust/users/{id}/qualification`、`industry/credentials`、`merchant-renewals` 和入驻原单资质动作；核验专用，商家线下核验要求个人账号 | `qualification_checks`、`industry_credentials`、`merchant_offline_evidence`；有效性影响公开及新预约 | 跨资质类型筛选、到期分组和历史结果保留。维持核验与运营审核分工 |
| 商家管理 | 权益与行业业务、积分兑换、推广素材和排期、行业发布及争议原单 | `commerce/*`、`industry/entries`、`industry/reports`、`industry-services/{id}/review`、`business/*`；运营处置，部分主体资料仅核验 | `benefit_orders`、`ad_campaigns`、`industry_entries`、`business_cases`；已有回执及原单 | 把推广运营、权益办理、行业队列和积分规则放到对应中心，沿用办理编号及旧深链接 |
| 用户管理 | 用户与微信、手机号、身份、业务资质状态 | `trust?section=users` 登录态，号码掩码，风险详情受权限控制；人工确认手机号禁用 | `app_users`、`app_identities`、`verified_phones`、`account_trust` | 增加按授权筛选的用户档案与状态时间线；真实实名服务未接通时显示实际状态 |
| 用户管理 | 贡献积分规则、调账、复核与申诉；站内会话治理从风险或举报进入 | `points/*` 为运营，`reports/{id}/evidence`、`trust/risks/{id}/evidence` 另需证据权限 | 积分账本、奖励事件与申诉；会话、举报证据按个案读取 | 独立积分和会话治理入口。会话治理按举报或风险工单处理，保留证据范围及访问记录 |
| 用户管理 | 个人数据办理，按编号、类型、状态筛选；原请求、答复、撤回与注销 | `privacy-requests`、`privacy-requests/{id}`、`privacy-requests/{id}/execute-closure`；隐私权限 | `privacy_requests` 和账号处理记录；通知回本人请求 | 保留专属权限、确认和审计。补办理期限、结果检索和注销后的关联数据验证 |
| 安全治理 | 风险管理、举报目录、申诉；举报目录已汇总内容、行业、资讯和纪念馆 | `report-records`、`review-report`、`industry/reports/{id}`、`home-reports/{id}`、`memorial/reports/{id}`、`trust/risks/{id}`、`trust/appeals/{id}` | 四类举报表、`risk_cases`、`trust_appeals`；已办结果与下架、通知相连 | 保留各来源状态语义。补风险、申诉历史、证据独立访问、处置时限及关联内容 |
| 公益与关怀 | 爱心传递，项目与账本、援助与监督、捐助与志愿、审计报表 | `charity/projects`、`requests`、`participations`、`report`、项目/凭证/公示动作；公益权限加个人账号 | 独立公益表与审计，机构凭证、援助办理和交付确认回本人记录，结项核对公示 | 增加名称/机构/阶段/时间组合筛选和数据摘要，复用现有账本、对账与公开规则 |
| 公益与关怀 | 悼念专区，家属授权及私有材料核验、内容审核、侵权/亲属异议 | `memorial/queue` 分运营和核验，`authorizations`、`proofs` 仅核验，`halls`、`reports` 运营 | 纪念馆、授权、提交快照、证据和举报；公开须同时满足多项条件 | 授权、悼念内容及争议分栏，补办结检索与材料访问留痕。开放所需授权另行验收 |
| 平台配置 | 地区与分类，地区启停、粗粒度分类开关、418 项准入浏览 | `catalog`、`trust/classification` 查询，`regions/status`、`categories/status` 等运营修改 | `service_regions`、`business_categories` 和固定分类合同；影响新业务准入 | 创建按 ID 浏览的三级分类管理。展示配置与准入独立，保留历史 ID、限制规则与版本 |
| 平台配置 | 公开地图点位，按名称、编号、对象类型检索，人工登记、撤下及地理解析诊断 | `map-locations`、`map-locations/{id}`、撤下与地理诊断；运营权限 | 公开点位与内容/门店/服务资格相连；小程序仅展示符合条件的点位 | 统一地图状态和变更历史。襄阳地理解析线上异常需另行核验 |
| 系统管理 | 操作日志、管理员账号、运行维护接口 | `trust?section=audit` 为运营，`accounts` 为个人超级管理员；`operations/health` 与 `operations/run` 为运营 | `trust_actions`、`admin_audit_events`、`admin_accounts`、`maintenance_jobs`、`operational_alerts` | 分离查看运维与执行维护权限，统一身份、结果与请求关联，增加可筛选日志及系统监控页面 |

主要实现入口为 `backend/admin/index.html`、`backend/admin/app.js` 及各业务脚本。静态站通过 `apps/admin/build.mjs` 从同一份页面源文件构建；本地 API 和生产 Nginx 另有限定的后台静态资源路径。增减资源时，构建、API 和 Nginx 的资源清单需共同验收。

## 三、优先整改与验收口径

| 级别 | 已确认的缺口 | 改法与验收 |
|---|---|---|
| P0 | 统计未排除测试对象。统计原始 SQL 对用户和商家申请直接计数；统一待办中普通发布过滤 `is_test`，商家待办及旧商家队列与入驻目录的过滤规则不一致 | 生产数据库专用，联调数据禁止迁入。统计、队列和目录按业务来源及测试标记使用一致条件。验证带测试标记的数据、仅开发身份、迁移前历史记录的表现 |
| P0 | 个人管理员授权日志在业务执行前写入。行业、信任与待办等部分业务记录只保存角色。维护重跑、部分高风险动作的授权粒度与重新确认能力待补 | 敏感动作记录个人管理员、对象、操作、结果、时间及请求关联。业务修改与成功日志同事务，失败和授权事件分别记录。复用现有超级管理员再认证，按动作补细粒度权限与短时确认 |
| P0 | 并发保护不一致。商家初审的目录提交版本，但兼容接口允许版本缺省；旧发布审核也接受可空 `expectedRevision`。各域的终态、事务与通知规则不同 | 逐条盘点调用方，再切换到严格版本契约。用双管理员复核同一版本、重复点击、重试、撤回及恢复测试，核对数据库、通知次数和小程序可见性 |
| P0 | 本机与生产尚无完整一致性证据。生产已实查开放状态，未有线上管理员、生产迁移和微信真机联动证据 | 从同一 Git 快照构建。验证版本、迁移校验和、真实微信、生产配置、回滚备份和独立恢复。保持公益、发布、纪念馆等现有开放门槛 |
| P1 | 当前工作台总数、待办分布有数据，但无趋势、地区筛选、统一处理结果或待办时限 | 用北京时间按天汇总。初期展示新增注册、新增提交、已审结等可追溯指标。按有业务区县的记录筛选，未归属计入独立口径。缺少合规活动事件时暂缓显示活跃用户曲线 |
| P1 | 导航大部分是平铺链接。表格、卡片、列表分页和详情形态不一。爱心传递当前按完整编号查询，缺名称、机构、阶段和登记日期组合筛选 | 统一菜单路由、分页、列表状态、状态标签与键盘可操作的详情抽屉。用浏览器确认切页、返回、深链接、失效会话、并发失败和过滤条件保留 |
| P1 | 登录后预加载各工作区。本机桌面样本在首屏统计出现前发出 27 个后台 API 请求，25 个不同路径。日志写入也随请求增长 | 首屏仅读会话、授权范围和本页，其他工作区首次进入再读。对分页、审计和统计做查询计划和索引验证。相同数据、授权和浏览器基线下比较请求数、延迟及内存 |
| P1 | 运维接口覆盖后台任务和异常状态，健康检查、备份、恢复、回滚已有命令。运维页面、定时备份保留、外部告警送达及生产恢复演练缺实证 | 系统监控接真实状态与采集时间。复用 systemd、Nginx、PostgreSQL 与现有备份脚本，验证磁盘、证书、任务异常和备份失败告警；恢复目标必须为隔离新库 |

权限基础可复用。后台按方法和路径默认拒绝未授权请求，写操作校验 CSRF。生产 Cookie 启用 `Secure`、`HttpOnly` 和 `SameSite=Strict`，个人账号版本变化使旧会话失效，会话当前存于单进程并有时限和上限。运营日志和备份权限分离，数据库运行角色不能改删主要审计表。进一步拆权限时，先以内置角色做等价映射，并用实际角色覆盖关键读写及历史访问。

## 四、业务链与数据链验收矩阵

| 链路 | 每次验收必须核对 |
|---|---|
| 居民发布、行业发布、首页资讯与商家服务 | 提交保存版本和须知快照，审核队列引用原单。通过进入允许的公开渠道，退回可在小程序读原因，重复操作产生一个结果。对拒绝、修订、下架、到期和重新审核核对列表、搜索、详情、地图及预约 |
| 商家入驻及资质、预约 | 原申请、材料、经营主体、服务与预约可追溯。撤权后阻断新预约并维持已有记录规则，恢复时重查有效性。核对两个账号读取范围、审核竞争及原单通知 |
| 举报、申诉、风险及会话 | 举报类型对应原对象。核查结论、下架和消息一致；证据权限单独验收；风险处置检查依据、时限、恢复及申诉结果 |
| 个人数据 | 本人提交、处理人权限、答复、取消和注销执行。检查旧账号会话失效、本人/他人可见性、依法保留记录与私密文件访问 |
| 爱心传递 | 援助、提议、监督和参与从提交到补件、核验、交付或答复。一笔有效回执对应原单。项目暂停/恢复、结项、凭证及公开账本分别核对；公益记录和运营积分保持隔离 |
| 悼念专区 | 发布授权、材料权限、内容审核、亲属异议、暂停展示与处理通知。并发变更需失效旧版本，检查公开入口关闭时的本人历史 |
| 地方分类 | 全量比对 27/83/418 及 43 个历史映射。验证分类状态、发布资格、历史记录定位、地图/搜索归类和续办；后台展示名、顺序、图标不可改写实体或历史 ID |

## 五、八阶段实施计划

每阶段提交小范围变更，交付文件清单、提交号、真实截图、运行过的测试、遗留问题和回滚点。优先保护 P0 链路，后台先本地联调，后续生产试运行单独验证。新增接口授权与页面入口同步落地。

| 阶段 | 实施与复用 | 验收及回滚 |
|---|---|---|
| 01 审计基线 | 源码、文档、数据库、接口/权限、现有回归及 Edge 截图。确认远端与生产基线差距 | 本报告及本地截图。文档提交，无数据库迁移，可独立恢复 |
| 02 导航与视觉系统 | 在现有 HTML/CSS/JS 上建立八中心、可折叠二级导航、菜单搜索、权限过滤、待办数字、当前路径。管理列表、弹窗、详情抽屉、空/失败状态共用组件 | 16 个既有工作区和深链接均可达。桌面、笔记本、平板验证键盘、焦点和布局。旧导航与样式可按源码提交切回 |
| 03 运营工作台 | 复用 `stats`、`workbench`、`operations/health`，增加真实时段统计和可支持的区域范围，按权限组织风险、快捷动作与健康状态 | 对 PostgreSQL 逐项核数，业务无数据时显示空态。统计和健康读取独立于写操作，新增接口可单独停用 |
| 04 业务模块 | 依表重组内容、广告、商家档案、资质、用户、积分、隐私、风险、公益、悼念、地图与三级分类目录。优先把已存在的服务端分页和精确查单迁到统一列表 | 按角色验证每项原有操作、历史和通知。新增筛选采用兼容参数，旧接口和旧 URL 可供回退 |
| 05 业务链与数据链 | 加固状态机、版本、幂等、并发、撤回恢复及通知投递。待办复用领域状态，统一记录来源和办理结果。先做发现的问题类目，再执行 418 项全量回归 | 对照本节之前的业务链矩阵逐一出证据；迁移增量且核对历史数据。迁移涉及不兼容结构时，走备份恢复和数据核对 |
| 06 权限与安全治理 | 细粒度权限、按对象范围访问、证据脱敏、审计与高风险再认证；收窄跨模块数据及敏感字段。P0 隔离、并发和日志问题随最早可安全验证的提交处理 | 覆盖个人管理角色、有限角色、普通用户与审批竞争。验证会话撤销、敏感数据、无调试入口，保留旧角色的经确认映射 |
| 07 生产运行 | 接轻量的监控和告警，验证结构化日志、容量、数据库备份保留、独立恢复、服务/包回滚。按 2 核 2GB、约 1000 名首期用户建立空闲及高峰实测基线 | 测试故障告警、恢复数据和私有文件可读、证书与资源阈值。应用与数据库兼容时回切版本，其他情况走已演练的恢复流程 |
| 08 全量验收 | 完整功能、接口、权限、并发和数据库回归，真实浏览器及小程序双端联动，核对生产 HTTPS、Git 提交、迁移、协议及包校验和 | 产出候选包与可追溯证据。各项有通过、失败或待验证状态；经确认的真实流程才开放，保留上一可恢复版本 |

设计参照用户附件。使用低饱和玫瑰 `#934365`、选中背景 `#F7EDF2`、页面 `#F5F6F8`、内容面 `#FFFFFF`、正文 `#20232B`、辅助色基准 `#747B88`。成功、警告、危险基准为 `#29966B`、`#D99B39`、`#D95757`，小字号和状态标签另验文字对比度。参考 48–56px 表格行高、20–24px 内容间距、6–8px 圆角和 16–20px 细线图标。工作台优先展示数据总览、统一待办、系统健康与可办快捷操作。列表依次布置摘要、组合筛选、表格、分页与详情抽屉，抽屉显示当前状态、允许的动作和处理记录。附件中的折线、指标、健康状态和测试项目均是参考。公网运营值只来自实际数据和探测。

健康卡分别说明证据范围。API 以健康探测及版本标识为准，数据库以就绪和迁移校验为准，微信以配置和最近真实登录结果为准，附件以受控读写检查为准。尚无采样时显示未验证，并记录最后检查时间。快捷操作复用已接通的后台审核、公告、商家办理与风险处置。

公益保持机构项目、凭证和账本公示。商家、积分、推广和预约保持原信息服务范围。会话治理沿用按工单授权的证据读取。地区开放、直接收款、支付、募捐或资金托管不由此次后台视觉和目录更新触发。

## 六、实测证据与未验证项

| 检查 | 结果 |
|---|---|
| 静态构建、小程序结构及官网基线 | 后台静态构建完成，31 页面、5 个底部导航、63 个 WXML 结构通过现有检查。官网本地 HTTP 测试 16 项通过 |
| 本机 Edge | 1440 宽打开 16 个工作区，检查活动导航和横向溢出；768 宽验证折叠菜单及举报页；1280 宽核对受限账号的公益、管理员入口隐藏。截图为本机联调数据 |
| 独立 PostgreSQL 常规回归 | 767 项通过，0 失败，0 跳过。包括角色与会话、内容与举报、商家预约、公益、悼念、个人数据和迁移等用例。418 项长回归单独执行 |
| 418 项独立业务链 | 418 个项目的适用生命周期在独立 PostgreSQL 和 HTTP 环境通过。含目录合同与父级测试共 420 项，0 失败，0 跳过。发布与审核通过的范围以测试环境开关和夹具为准 |
| 备份恢复与生产脚本语法 | Docker 隔离库实际执行备份、校验和检查和恢复。92 张表指纹一致，50 张含验证数据；验证拒绝向非空库恢复及拒绝损坏备份。安装脚本和运维脚本语法通过。生产恢复未验证 |
| 既有本机交叉验收 | 基线已有商家资质、行业核验、预约、举报、隐私、推广、权益及公益办理的本机证据。当前阶段浏览器覆盖导航和部分目录，生产双端验收尚待执行 |
| 生产范围 | 上一轮公开实查健康接口返回 0.25.0，未返回部署提交或迁移号；正式发布关闭、公益关闭、襄阳解析返回 502。当前阶段服务器配置、生产数据、管理后台部署、告警、正式身份和真机流程未验收 |

本地工作台、商家入驻、爱心传递、平板导航截图与浏览器运行结果位于忽略目录 `dist/production/admin-v2-audit/`。本报告只提交文档。App、官网、管理 API、迁移和生产配置处于审计基线。

### 核对源码与回滚基线

- [页面及工作区](../backend/admin/index.html) · [导航、列表和刷新流程](../backend/admin/app.js) · [后台构建](../apps/admin/build.mjs)
- [管理路由与会话](../backend/src/server.js) · [按方法允许列表](../backend/src/admin-permissions.js) · [统一待办及操作](../backend/src/review-workbench.js) · [运维接口](../backend/src/maintenance.js)
- [统计与业务数据库访问](../backend/src/pg-repository.js) · [迁移](../backend/migrations) · [生产数据库权限](../infrastructure/postgres/production-role-grants.sql) · [备份、恢复及回滚](../infrastructure/production/ROLLBACK_GUIDE.md)
- [分类合同](../miniprogram/utils/classification-contract.js) · [历史分类映射](classification-legacy-access.json) · [418 项链路测试](../backend/tests/project-journeys-integration.test.js) · [CI](../.github/workflows/ci.yml)
- 第一阶段仅新增本报告，当前应用基线为 `c3ebc38`。切回本地 `remediation/v1` 即可回到审计前工作区。后续若已应用数据库迁移，按备份和恢复流程核对数据后回切应用。

## 附录 · 接口方法与权限来源

下表记录源码允许列表的路径模式，公共登录入口另列。模式中的 `{id}` 对应 UUID，查询参数及对象状态还需遵守各领域校验。带 `session` 的列表会按角色过滤；身份和手机号路径的允许记录不代表已经开通对应认证服务。

| 方法 | 路径模式（省略 /admin/api/） | 权限 |
|---|---|---|
| GET | `login-mode` | 公共 |
| POST | `login` | 公共，限流并验证账号 |
| GET | `charity/(projects\|requests\|participations\|report\|projects/{id}/ballots)` | charity |
| POST | `charity/(projects\|projects/{id}/(ledger\|close\|volunteer-intake\|statement-preview\|statement-publish\|verification\|publication)\|(?:requests\|ballots\|participations)/{id}/review)` | charity |
| GET | `accounts` | administrator-management |
| GET | `trust/classification/C\d{2}G\d{2}S\d{2}` | session |
| POST | `accounts` | administrator-management |
| PUT | `accounts/{id}` | administrator-management |
| GET | `trust/users/{id}/qualification` | qualification |
| GET | `memorial/queue` | qualification-or-operations |
| GET | `memorial/(?:authorizations\|proofs)/{id}` | qualification |
| POST | `memorial/authorizations/{id}` | qualification |
| GET | `memorial/halls/{id}` | operations |
| POST | `memorial/(?:halls\|reports)/{id}` | operations |
| GET | `publication-records/{id}` | operations |
| GET | `(session\|catalog\|trust/classification\|stats\|trust\|queue\|workbench)` | session |
| POST | `logout` | session |
| GET | `report-records(?:/{id})?` | operations |
| GET | `workbench/[a-z]+/{id}` | task |
| GET | `privacy-requests(?:/{id})?` | privacy |
| POST | `privacy-requests/{id}(?:/execute-closure)?` | privacy |
| GET | `(?:reports\|trust/risks)/{id}/evidence` | evidence |
| GET | `licenses/{id}` | qualification |
| POST | `approve-merchant` | qualification |
| GET | `merchant-renewals` | qualification |
| GET | `merchant-applications(?:/{id})?` | qualification-or-operations |
| POST | `merchant-applications/{id}/(?:offline-evidence\|renewal\|qualification-revocation\|qualification-reinstatement)` | qualification |
| POST | `trust/users/{id}/(?:identity\|phone\|qualification)` | qualification |
| GET | `industry/credentials(?:/{id})?` | qualification |
| POST | `industry/credentials/{id}` | qualification |
| GET | `home-advertisers` | qualification-or-operations |
| POST | `home-advertisers/{id}` | qualification |
| GET | `media/{id}` | qualification-or-operations |
| GET | `(?:comments\|operations/health\|points/rules\|points/users/{id})` | operations |
| POST | `(?:regions\|regions/status\|categories/status\|review\|review-service\|review-report\|comments/review\|emergency-remove\|operations/run)` | operations |
| GET | `map-locations(?:/{id})?` | operations |
| POST | `map-locations/(?:{id}/withdraw\|geocoder-check)` | operations |
| PUT | `map-locations/{id}` | operations |
| POST | `trust/(?:users/{id}/risk\|risks/{id}\|appeals/{id})` | operations |
| POST | `points/(?:rules/[a-z0-9_]+\|rewards/{id}/(?:review\|reverse)\|appeals/{id}/review\|users/{id}/adjust)` | operations |
| GET | `home-(?:cities\|targets\|content\|reports)` | operations |
| POST | `home-(?:content\|advertisers\|reports/{id}\|content/{id}/review)` | operations |
| PUT | `home-content/{id}` | operations |
| GET | `commerce/(?:offers\|orders\|slots\|campaigns)` | operations |
| GET | `commerce/(?:orders\|campaigns)/{id}` | operations |
| GET | `commerce/advertisers/{id}` | qualification |
| POST | `commerce/(?:offers\|slots\|orders/{id}\|slots/{id}\|campaigns/{id}/(?:review\|status))` | operations |
| PUT | `commerce/offers/{id}` | operations |
| GET | `industry/(?:entries\|reports\|entries/{id})` | operations |
| POST | `industry/(?:entries\|reports)/{id}` | operations |
| POST | `industry-services/{id}/review` | operations |
| GET | `business/(?:disputes\|cases/{id})` | operations |
| POST | `business/cases/{id}` | operations |
