# 阿里云站点运行说明

## 本机和服务器

在项目目录执行 `node deploy/package.cjs`。脚本只从白名单生成发布包，输出路径在 `.local/` 内。包中 public 才是网页根目录。automation、community、deploy、scripts 和 seed 只能由服务器读取。不要把整个仓库或发布包目录配置为网站根目录。

服务器通过现有 SSH 管理连接上传，校验打包时输出的 SHA-256 后解包到空的 `/opt/steelstructure/releases/steel-时间戳`。使用该目录作为工作目录，执行 `sudo bash deploy/install.sh`。需要 Caddy、Python 3.12、SQLite、curl、systemd、不可登录的 steelbrief 账户和 `/opt/steelstructure/node/node` 中经官方校验的 Node 24。首次部署需要预建 `/var/lib/steelstructure` 供该账户写入，`/etc/steelstructure` 和 `/var/backups/steelstructure` 仅允许管理员访问。

安装会测试仅限服务器内部访问的站点，保留线上已存在的简报和用户数据。更新代码时要检查 `current` 和 `previous` 两个版本。代码回退不会回退 SQLite 和用户投稿。回退前确认旧版本兼容当前数据库。GitHub Pages 保留旧版静态前端，无法运行论坛和定时采集。

切换 DNS 前保存主域名的 A、AAAA 和 www 记录。只切换网站记录，保留所有其他记录。使用 `sudo bash deploy/activate.sh` 将验证过的配置引入服务，并平滑重载 Caddy。检查主域名 HTTPS、www 跳转、社区健康接口、公告时间、地图和已有虚拟主机。故障时用已保存的解析值恢复 DNS，将此次修改前的 Caddyfile 备份与当前配置核对，验证后再重载，保留此后新增的其他站点配置。

## 日常管理

```sh
systemctl list-timers 'steel*'
sudo journalctl -u steelstructure@brief.service -u steelstructure@collect.service -n 15
sudo systemctl start steelstructure@collect.service
sudo systemctl status steel-community.service
sudo -u steel-community python3 -B /opt/steelstructure/current/community/server.py review list
```

社区运行时使用 systemd 的独立账户。审核结果留在受控终端，勿把联系邮箱复制到公开交流渠道。具体操作见[社区审核说明](../community/README.md)。新帖和回复须逐条审核后上线。`hide` 可撤回已发布内容。

北京时间 07:00 与 18:00 采集官网公告。6 个初始来源的近期标题按规则归类，保留原文地址、公告日期和来源名称。未配置生成模型时，只自动更新公开的公告区、项目后续公告和私有队列。编辑简报保留实际刊期。自动翻译和撰稿配置见[采集说明](../automation/README.md)。模型授权仅通过管理员私有环境文件 `/etc/steelstructure/automation.env` 提供。

服务器的工作副本位于 `/var/lib/steelstructure/site`，私有审核目录为 `/var/lib/steelstructure/state`。编辑稿在工作副本用 `scripts/publish-brief.js --dry-run` 校验，审核通过再运行同一命令去掉 `--dry-run`，随后触发 `steelstructure@collect.service`。公开数据以原子切换的快照提供，采集全部失败时保留旧版。站点不会把服务器上的私人数据同步回 GitHub。

每天 02:15 在 `/var/backups/steelstructure` 生成两份经过完整性检查的 SQLite 备份和发布数据归档，保留约 14 天。备份与原数据库同机，需要另行配置受控异地存储才能防范整机丢失。密钥不属于发布包或此备份。
