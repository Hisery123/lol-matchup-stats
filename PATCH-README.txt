v0.10.1 类型修复补丁

修复 v0.10.0 在打包/类型检查时的错误：
- MatchupPreviewSnapshot 缺少 matchupMode 字段

覆盖内容：
- package.json
- src/main/database/repositories/matchup-stats-repository.ts

不改数据库，不需要 npm install，不需要重新扫描。
