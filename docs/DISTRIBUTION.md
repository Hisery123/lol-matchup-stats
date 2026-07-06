# Windows 分发说明

## 发布者怎么打包

开发电脑要求：Windows 10/11 64 位、Node.js 已安装。

最省事：双击项目根目录的：

```text
一键打包Windows版.bat
```

或 PowerShell：

```powershell
cd D:\lol-matchup-stats-app-v0.9.0
npm install --registry=https://registry.npmjs.org/
npm run package:win
```

输出位于：

```text
release\
```

会生成：

- `LOL-Matchup-Stats-Setup-0.9.0-x64.exe`：安装版
- `LOL-Matchup-Stats-Portable-0.9.0-x64.exe`：便携单文件版
- `SHA256SUMS.txt`：文件校验值

## 群友怎么用

群友不需要安装 Node.js、npm、Python、Anaconda 或 Visual Studio。

只需要：

1. Windows 10/11 64 位。
2. 打开并登录腾讯国服英雄联盟客户端。
3. 双击安装版或便携版。
4. 软件自动识别当前登录大区。
5. 可以统计登录账号，也可以精确查询当前大区其他玩家。

## 安装版和便携版的区别

### 便携版

推荐发群里测试。

- 单个 `.exe`
- 不需要安装
- 双击即用
- 软件数据库仍保存在 Windows 用户目录，不会跟着 exe 到处移动

### 安装版

适合长期使用。

- 可以选择安装目录
- 创建开始菜单和桌面快捷方式
- 卸载默认保留本地统计数据库

## 数据位置

每台电脑、每个 Windows 用户独立保存：

```text
%APPDATA%\lol-matchup-stats\data\lol-matchup.sqlite3
```

发布包不会包含发布者自己的比赛数据库。

## 重要限制

- 当前仅支持 Windows x64。
- 客户端未登录时，软件不可用。
- 登录哪个大区，就只能查询当前大区玩家。
- 这是非官方只读工具，不受 Riot Games 或腾讯官方背书。
- 当前发布包未做商业代码签名，Windows 可能出现 SmartScreen 提示。

## 更新版本

以后把新版安装包/便携版发给群友即可。数据库路径固定为：

```text
%APPDATA%\lol-matchup-stats
```

所以升级应用不会自动删除历史扫描数据；数据库 Schema 继续由应用迁移。
