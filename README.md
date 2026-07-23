# LOL 个人对位统计 v0.10.1

这是 v0.10.0 的类型修复版本。

## 修复

- 修复打包时 `MatchupPreviewSnapshot` 缺少 `matchupMode` 的 TypeScript 错误。

## 功能保持

- 先选择英雄，再查看该英雄对位。
- 支持“常规分路对位”。
- 支持“敌方全部英雄”视角。

## 安装

覆盖到现有项目后运行：

```powershell
npm run typecheck
npm run dev
```

打包：

```powershell
npm run package:win
```
