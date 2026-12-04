# 更新、备份和恢复

将新版服务器压缩包解压到新的目录并验证内外两份 SHA256 清单。从该目录运行：

```bash
sudo bash infrastructure/production/install.sh update
```

检测到增量迁移时，先审阅迁移并用已有备份在独立数据库演练。确认停机窗口和升级方案后执行：

```bash
sudo bash infrastructure/production/install.sh update --apply-migrations
```

更新在切换版本前暂停后端并生成数据库、配置和私密文件备份。新版通不过就绪检查时，满足迁移一致性的旧版可自动恢复。数据库版本发生变化时，通过受控恢复流程检查如何接续部署。

需要人工切回已安装版本时，从部署包目录执行：

```bash
sudo bash infrastructure/production/install.sh rollback 版本清单中的旧版本ID
```

旧程序的迁移历史必须与现有数据库一致。迁移失败后，从日志、当前迁移状态及备份路径确认已应用的版本，再选择继续修复或进行恢复。可从更新包目录只读校验最近备份，查看其目录、版本和时间：

```bash
sudo bash infrastructure/production/install.sh backup-status
```

使用选定的可信备份在独立空库恢复演练：

```bash
sudo bash infrastructure/production/install.sh backup
sudo bash infrastructure/production/install.sh restore /var/backups/cunmeimei/backup-实际目录 restore_drill_trial
```

单独执行备份也会短暂停止 API，请安排维护窗口。恢复命令会创建一个新的 `restore_drill_*` 数据库，把私密文件和配置解到备份区内的隔离目录。核对数据、媒体和密钥后再安排正式数据恢复或切换。备份文件包含隐私数据和凭据，备份位置须限制权限。

如果要停用应用，先完成备份，再执行 `sudo bash infrastructure/production/install.sh uninstall --confirm`。版本目录、数据库、配置和私密文件可用于后续恢复。
