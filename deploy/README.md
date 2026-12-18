# 阿里云站点运行说明

## 本机和服务器

在项目目录执行 `node deploy/package.cjs`。脚本只从白名单生成发布包，输出路径在 `.local/` 内。包中 public 才是网页根目录。automation、community、deploy、scripts 和 seed 只能由服务器读取。不要把整个仓库或发布包目录配置为网站根目录。

服务器通过现有 SSH 管理连接上传，校验打包时输出的 SHA-256 后解包到空的 `/opt/steelstructure/releases/steel-时间戳`。使用该目录作为工作目录，执行 `sudo bash deploy/install.sh`。需要 Caddy、Python 3.12、SQLite、curl、systemd、不可登录的 steelbrief 账户和 `/opt/steelstructure/node/node` 中经官方校验的 Node 24。首次部署需要预建 `/var/lib/steelstructure` 供该账户写入，`/etc/steelstructure` 和 `/var/backups/steelstructure` 仅允许管理员访问。

解包时使用 `tar --no-same-owner --no-same-permissions`，检查目录和脚本归属 root 并禁止其他用户写入。安装会测试服务器内部预览站点，保留线上已有简报、EPC 企业动态和用户数据。更新代码时要检查 `current` 和 `previous` 两个版本。代码回退不会回退 SQLite 和用户投稿。回退前确认旧版本兼容当前数据库及定时器。GitHub Pages 保留旧版静态前端，无法运行论坛和定时采集。

编审任务依赖服务器已有的 Codex 授权和独立安装的 Linux 客户端。客户端和同版本检索组件位于 `/opt/steelstructure/codex/bin`。在 `/etc/steelstructure/epc-watch.json` 中用 JSON 对象维护公司公开名称与官网域名数组的对应关系。仅管理员可读，权限为 0600。配置中不放客户报告、联系人或关系说明。此文件和登录凭证均不进入发布包。首次迁移前另行保管配置。服务器上的授权失效或用量耗尽时，检查编审日志，通过原有登录方式恢复后再运行相应服务。

切换 DNS 前保存主域名的 A、AAAA 和 www 记录。只切换网站记录，保留所有其他记录。使用 `sudo bash deploy/activate.sh` 将验证过的配置引入服务，并平滑重载 Caddy。检查主域名 HTTPS、www 跳转、社区健康接口、公告时间、地图和已有虚拟主机。故障时用已保存的解析值恢复 DNS，将此次修改前的 Caddyfile 备份与当前配置核对，验证后再重载，保留此后新增的其他站点配置。

## 日常管理

```sh
systemctl list-timers 'steel*'
sudo journalctl -u steelstructure@brief.service -u steelstructure@collect.service -n 15
sudo journalctl -u 'steel-editor@*.service' -u 'steel-publish@*.service' -n 30
sudo systemctl start steelstructure@collect.service
sudo systemctl status steel-community.service
sudo -u steel-community python3 -B /opt/steelstructure/current/community/server.py review list
```

社区运行时使用 systemd 的独立账户。审核结果留在受控终端，勿把联系邮箱复制到公开交流渠道。具体操作见[社区审核说明](../community/README.md)。新帖和回复须逐条审核后上线。`hide` 可撤回已发布内容。

定时器使用北京时间，开机后补跑错过的周期。网站无需连接本地电脑。

| 时间 | 云端操作 |
| --- | --- |
| 07:00 | 采集公开公告，更新私有候选队列、公开公告和项目后续消息。 |
| 07:05 | 开始检索、起草与复核双语产业链简报及 EPC 公司动态。通过校验后发布。 |
| 18:00 | 先采集公告，再复核并发布符合条件的 EPC 公司动态。晚间不会重发简报。 |

采集始终使用 `run.cjs --mode collect`。编审服务独立运行，使用服务器已有的 Codex 登录。检索只传入公开资料与公司名称、官网域名。原始候选和复核结果保存在 `/var/lib/steel-editor`。复核完成后，独立的离线发布服务检查日期、来源、双语字段、公司域名及跨栏目重复，拒绝覆盖已刊简报。晨报先经 Node 预检再写入。项目清单跟随简报，未核实坐标的项目进入待定位列表。无新增时保留上次刊期。编审或发布失败后各可重试一次，采集器可独立运行。

每日简报目标为 6 至 8 条。分别检索加工制造、钢材市场、标准与涂装、业主与基建、项目和 EPC 动态。符合条件的简报少于 6 条时，补查海外行业动态、技术资料、公共采购和钢厂供货信息，仍有缺口时可在剩余时间内重试最多两个失败的方向。优先保证题材多样，通常每个行业主题最多两条，仍有缺口时可选第三条。每期合计最多 8 条，少于目标时只发已核实的内容。EPC 公司动态单独计数。只有具备项目、业主等信息的钢结构进展才进入项目索引。

排障时先查编审日志的 `desk`、`candidates`、`opened`、`approved` 和 `failedDesks`，再查发布日志的 `dry`、`issue`、`sectionCounts` 和 `epcAdded`。需要重新检索时，运行 `sudo systemctl start steel-editor@morning.service` 或 `sudo systemctl start steel-editor@evening.service`，随后检查相应的 `steel-publish@` 日志和线上数据。若需验证编审与发布预检且不写入网站，使用 `sudo systemctl start steel-editor@trial.service`，避开正常调度时段。试编也排除已经刊发的消息，确认 `steel-publish@trial.service` 日志中 `dry` 为 `true`。

服务器的工作副本位于 `/var/lib/steelstructure/site`，私有审核目录为 `/var/lib/steelstructure/state`。编辑稿在工作副本用 `scripts/publish-brief.js --dry-run` 校验，审核通过再运行同一命令去掉 `--dry-run`，随后触发 `steelstructure@collect.service`。公开数据以原子切换的快照提供，采集全部失败时保留旧版。站点不会把服务器上的私人数据同步回 GitHub。

每天 02:15 在 `/var/backups/steelstructure` 生成两份经过完整性检查的 SQLite 备份和发布数据归档，保留约 14 天。备份与原数据库同机，需要另行配置受控异地存储才能防范整机丢失。密钥不属于发布包或此备份。
