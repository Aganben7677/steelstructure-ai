# Steelstructure.ai 行业社区

使用 Python 3.12 标准库和 SQLite。服务始终只监听本机回环地址。讨论帖与回复先进入审核队列，经管理员批准才会出现在公开列表、详情和搜索结果中。网站没有公开审核接口，也不会发送邮件。

## 运行

在应用根目录执行下列命令。生产环境使用独立的低权限服务账户，管理命令也应以同一账户、同一数据目录运行。

```sh
export STEEL_COMMUNITY_DIR=/var/lib/steel-community
export STEEL_COMMUNITY_PORT=18491
export STEEL_COMMUNITY_ORIGINS=https://steelstructure.ai,https://www.steelstructure.ai
python3 community/server.py
```

上面展示的是默认值。数据目录必须位于网站和 Git 仓库之外，且仅对服务账户开放。程序会创建目录与 `community.sqlite3`。不要把数据库、审核结果、日志或备份放进网页目录。保留独立受限的数据库备份，使用 SQLite 在线备份并验证恢复结果。

反向代理将 `/api/community/*` 转发到 `127.0.0.1:18491`，保留浏览器访问的原始 Host，按真实协议和地址设置 X-Forwarded-Proto 和 X-Forwarded-For。最后一个转发地址必须由可信代理写入。不得使用来自请求客户端的未核实地址。`/community/thread/*` 和 `/community/sitemap.xml` 交给同一服务的 `discover.py`。只向外提供公开页面和指定接口。代理对社区关闭包含原始 IP 或正文的日志，设置连接、超时和请求大小限制。不要直接暴露 Python 监听端口。

```sh
curl -f http://127.0.0.1:18491/api/community/health
python3 -B community/check.py
```

自测在独立临时目录和随机回环端口运行，不向生产库写入样例。开发站点使用独立的 `STEEL_COMMUNITY_DIR`，把 `STEEL_COMMUNITY_ORIGINS` 设置成浏览器实际访问的完整来源，包含本地协议和端口。不要在生产配置中加入测试来源。

## 人工审核

```sh
python3 community/server.py review list
python3 community/server.py review show 42
python3 community/server.py review approve 42
python3 community/server.py review hide 42
python3 community/server.py review reject 43
```

把示例编号换成队列中的实际编号。`list` 查看待审核内容，`show` 查看单条记录，包括可选的私密联系邮箱。仅在受控终端查看，不要把命令输出发到群聊或粘贴到网页。

1. 核对标题、分类和正文，回复时结合父帖判断是否相关。
2. 检查有没有隐写联系方式、地址、保密项目、诱导交易或冒用企业身份等内容。公开字段有基础格式过滤，仍需人工核查。
3. 确认可以公开后执行 `approve`。帖子通过后才能提交回复，每条回复独立审核。
4. 要撤回已发布的主题或回复，执行 `hide`。记录退回待审，可再次批准。隐藏主题也隐藏其下的回复。
5. 对不应公开的待审内容执行 `reject`。该命令直接删除待审记录及其私密邮箱。已有回复的主题只可隐藏。

私密邮箱可留空，存在 SQLite 中，公开 API 和搜索均不返回它。仅在业务需要的期限内保留这些信息。限制数据库和备份的读取权限。服务不保存原始 IP。限流在进程内使用每次启动随机生成的密钥对地址摘要，每个 IPv4 地址或 IPv6 /64 网段每十分钟最多尝试提交五次，服务重启后计数重置。该机制面向单进程部署。

## 接口约定

| 请求 | 行为 |
|---|---|
| `GET /api/community/health` | 检查服务与数据表 |
| `GET /api/community/threads?category=&q=&page=1` | 查询审核通过的主题，每页十二条，按编号从新到旧 |
| `GET /api/community/threads/42` | 查看公开主题及按编号排序的已批准回复 |
| `POST /api/community/threads` | 提交主题，返回 202 与待审编号 |
| `POST /api/community/threads/42/replies` | 回复公开主题，返回 202 与待审编号 |

分类可选 `resource`、`service`、`question`、`demand`。检索词最多 100 字符，在公开主题的标题、正文、昵称、组织及地区中按字面子串匹配。查询参数用 UTF-8 编码。

写入请求必须来自允许的同源浏览器页面，使用 `application/json`，正文上限 48 KiB。主题须包含 `title`（4 至 120 字符）、`category`、`body`（10 至 3000 字符）、`author`（2 至 60 字符）及布尔值 `consent: true`。回复省略标题和分类。`organization` 与 `region` 各最多 100 字符，`contact` 仅接受可选邮箱，`website` 必须留空。

公开字段只接受纯文本。客户端显示内容时应使用 `textContent` 或同等的 HTML 转义。HTTP 失败响应使用 `{"error":"CODE"}`。限流返回 429，未公开或不存在的主题统一返回 404。
