# LOL 个人对位统计 · v0.9.0

腾讯国服 Windows 桌面工具：统计个人英雄对位胜率，并支持精确查询当前大区其他玩家。

## 普通开发运行

```powershell
npm install --registry=https://registry.npmjs.org/
npm run typecheck
npm run dev
```

## 打包给群友

最省事：

```text
双击：一键打包Windows版.bat
```

或：

```powershell
npm install --registry=https://registry.npmjs.org/
npm run package:win
```

完成后看：

```text
release\
```

重点文件：

- `LOL-Matchup-Stats-Portable-0.9.0-x64.exe`：推荐群内直接分发
- `LOL-Matchup-Stats-Setup-0.9.0-x64.exe`：安装版
- `SHA256SUMS.txt`：SHA-256 校验值

详细说明见：`docs/DISTRIBUTION.md`。

## 群友使用条件

- Windows 10/11 64 位
- 已打开并登录腾讯国服客户端
- 无需 Node.js / npm / Python / Visual Studio

登录哪个大区，软件就连接哪个大区；可精确查询该大区其他玩家。

## 数据位置

应用固定使用：

```text
%APPDATA%\lol-matchup-stats\data\lol-matchup.sqlite3
```

安装版、便携版、开发版共用这个路径，因此当前已有整赛季数据不会因打包而丢失。

## 当前状态

- 当前玩家识别
- 当前大区任意玩家精确查询 (`gameName#tagLine`)
- SGP 整赛季分页扫描与断点
- 单双排 / 单双排 + 灵活排位统计范围
- MatchFact 标准化
- SQLite 本地缓存
- 英雄头像和中文名
- ADC / 辅助双对位统计
- 对位详情比赛列表
- Windows 安装版 + 便携版打包

## 免责声明

这是非官方只读工具，不受 Riot Games 或腾讯官方背书。当前发布包未做商业代码签名，Windows 可能对首次下载的可执行文件显示安全提示。
