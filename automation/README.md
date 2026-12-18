# 钢结构产业链简报、EPC 动态与公告采集

阿里云正式站的采集、双语编审和发布由 systemd 分别运行。定时器、Codex 授权、企业来源管理和排障步骤见[云端运行说明](../deploy/README.md)。下文介绍独立采集器与可选的手动审核流程，正式站只调用其中的 `collect` 模式。

## 云端编审

固定的六个公告来源负责提供工程线索。云端 `editor.py` 还会独立检索中英文一手资料，按加工制造、原材料、标准与涂装、业主、道路桥梁、物流等方向分批选稿，必要时补搜海外要闻及技术动态。目标为 6 至 8 条，每条附原文和日期。EPC 公司动态使用单独的企业官网清单。另一轮检索逐条打开原文，只有复核通过且记录了原文访问结果的稿件才能进入发布校验。

优先考虑最近 48 小时的消息。普通消息的日期最多距今 7 天，市场数据 10 天，加工制造 14 天，涂装技术 21 天，标准发布或实施 30 天。滚动数据注明统计周期，标准区分发布日期与实施日期。已刊链接、标题和同一事件不再入选。审核证据只保存在服务器私有目录。各方向独立审核，部分来源不可用时保留其他通过复核的稿件。

在项目根目录运行离线测试，不需要服务器凭据或网络访问。

```sh
python3 -B automation/check_editor_rules.py
python3 -B automation/check_editor.py
node scripts/check-publish.cjs
```

## 独立公告采集器

运行环境为 Node.js 20 或更高版本，使用内置模块。采集器每次运行一次，由服务器定时器按计划调用。部署时将 `run.cjs`、`sources.cjs`、`draft.cjs` 放在同一目录。

## 首次运行

`STEEL_STATE_DIR` 必须是独立的私有目录，使用绝对路径，放在代码与网站目录之外。建议由专用服务账户持有，目录权限设为 0700，文件权限设为 0600。网站只开放公开资源。请勿公开配置、报告、草稿、证据、密钥或脚本。

`STEEL_SITE_DIR` 指向包含 `scripts/publish-brief.js` 和已有 `data/` 的网站副本。未指定时使用当前项目根目录。采集只读取站点数据。发布需要能写入该副本的 `data/`，不会提交或推送 Git。

```sh
export STEEL_STATE_DIR=/var/lib/steelstructure/state
export STEEL_SITE_DIR=/var/lib/steelstructure/site
node automation/run.cjs --mode collect
node automation/run.cjs --mode review
```

首次启动会在状态目录生成 `config.json`。此后直接维护这份私有配置。默认按上海日期计算，报告与简报候选覆盖最近 21 个自然日，每轮最多提取 5 篇。以下是精简配置，替换 `sources` 将覆盖默认列表。

```json
{
  "timeZone": "Asia/Shanghai",
  "days": 21,
  "maxArticles": 5,
  "sources": [
    { "name": "Fluor", "url": "https://newsroom.fluor.com/rss/pressrelease.aspx" },
    { "name": "McDermott", "url": "https://www.mcdermott.com/news-insights/press-releases", "prefix": "/press-release-detail/" }
  ]
}
```

- 默认使用 Fluor、Seaway7 的官方 RSS 和 McDermott、Aker Solutions、JGC、Saipem 的公开新闻索引。只添加你核实过的一手来源，使用公开 HTTPS 地址，不带访问令牌。
- RSS 读取 `pubDate` 或 `dc:date`，Atom 读取 `published`。带 `prefix` 的来源按官网 HTML 索引处理，限制文章路径，并从链接内文字、时间标签或带日期的路径读取日期。数字斜线日期按月/日/年解析。没有可辨认发布日期时跳过。
- 只接收同源文章链接。采集不跟随重定向，不执行页面脚本。单次响应上限为 3 MB。官网改版或请求受限时，先检查原始栏目和日期格式，勿用采集日期补填缺失的源日期。

## 模式与输出

`collect` 只采集公开索引。最近 90 天内的历史条目可进入私有队列，以 URL 和同一来源同日同题去重。与已有刊期重复的 URL 不参与起草。无新增公告是正常结果。首次导入也可能包含已刊历史公告。

- `inbox.json` 保存数组，字段为 `id`、`name`、`url`、`title`、`date`。其中 `id` 为规范化链接的 SHA-256 前 24 位十六进制值。
- `report.md` 列出待审核稿、近期未采用的原始公告和本轮采集异常。队列可能包括财报或人事新闻，需进一步筛选。
- 成功时标准输出为一行 JSON，含 `mode`、`date`、`added`、`pending`、`failed`、`drafts`、`published`。单一来源失败时保留其他来源结果。全部来源失效时退出码非零，保留已有队列及站点数据。异常时查看标准错误和私有报告。

`brief` 先采集，未配置模型时只生成队列与报告。启用模型后，它筛选工程线索，仅向模型提供入选公开公告的相关内容。它核对正文与索引日期、证据片段、组织名称、来源链接及简报结构，再生成 `drafts/YYYY-MM-DD.json` 和私有的 `drafts/YYYY-MM-DD.evidence.json`。原文访问受阻的记录只留在队列中。已刊日期、已有同日草稿及其他未发布稿件占用的链接均会跳过。

`review` 在本地列出当前草稿和待核公告，不调用模型或采集网站。编辑审核后，只有主动指定 `--publish` 才会走正式发布流程。没有模型时，可依照[刊期数据说明](../data/intelligence/README.md)手工编制日期文件。逐条核实承包范围、项目阶段、业主和承包商身份、金额、数字、双语一致性和企业 ID。尤其注意把潜在钢构需求与确定的采购邀请区分开。

```sh
node automation/run.cjs --mode brief
node automation/run.cjs --mode review
node automation/run.cjs --mode review --publish YYYY-MM-DD
```

将最后一行的日期换成已核准稿件的刊期。发布前会要求每条来源的名称、日期和链接与窗口内的私有队列一致，再调用站点发布脚本的 `--dry-run`。阻止未来刊期、已刊日期和覆盖更新刊期的操作。修订历史稿请使用站点原有发布流程。

## 可选模型与自动发布

通过服务的私有环境注入 `OPENAI_API_KEY` 和 `OPENAI_MODEL`，两项齐全后 `brief` 才会调用模型。可选 `OPENAI_BASE_URL` 默认为 `https://api.openai.com/v1`。服务须支持 Chat Completions 及 JSON 对象输出。配置其他服务商时，使用该服务商签发的密钥。模型调用可能产生费用，所选公告内容会发送给配置的服务商。

默认仅起草。只有明确设置 `STEEL_AUTO_PUBLISH=1` 后，本轮新生成的稿件才可能自动发布。要求所有条目置信度为高、原始正文包含相关数字、各来源与正文核查无失败，并经第二次模型调用对两种语言逐条批准。任何一项未通过都不会自动发布。二次模型检查仍可能出错，建议保留人工复核。请勿将自动发布用于私密或未经授权的内容。

在项目根目录运行 `node automation/check.cjs` 可用临时站点与模拟来源测试采集、去重、失败保护和审核，不访问外网或消耗模型额度。
