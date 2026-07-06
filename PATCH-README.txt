LOL 个人对位统计 v0.6.0 覆盖补丁

1. 关闭正在运行的 npm run dev（Ctrl+C）。
2. 将本补丁内 package.json、README.md、docs、src 覆盖到现有项目目录。
3. 不删除 SQLite，不需要 npm install。
4. 运行：
   npm run typecheck
   npm run dev

启动后会自动从 Riot Data Dragon 加载：
- 当前最新版本号
- zh_CN 英雄数据
- 英雄头像 URL
- 召唤师头像 URL

Data Dragon 加载失败不会影响已有战绩和统计。
