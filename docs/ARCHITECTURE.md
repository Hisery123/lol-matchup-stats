# Architecture Snapshot

## Main process

拥有全部真实业务能力：国服客户端发现、LCU/SGP 只读请求、未来扫描状态机、SQLite、Repository、领域解析。

## Preload

只暴露三个显式方法：`getSnapshot`、`refreshClient`、`onSnapshotChanged`。不暴露通用 IPC。

## Renderer

只负责 UI，不能直接访问 Node.js、SQLite、文件系统、客户端或 token。

## 数据真相层级

1. 完整标准化比赛事实是正式真相。
2. 玩家统计资格是可重算的版本化结果。
3. 对位胜率只是派生视图。
4. 腾讯原始 JSON 不进入正式数据库。

## SQLite runtime

The app uses the built-in `node:sqlite` module from Electron's bundled Node.js runtime. No native npm addon or local C++ toolchain is required.

## Static game assets (v0.6.0)

Riot Data Dragon is treated as optional display metadata, never as match truth.

- Main process downloads version metadata and localized champion metadata.
- Champion lookup is keyed by numeric championId.
- Renderer receives only normalized static metadata and official CDN image URLs.
- A Data Dragon outage must never invalidate MatchFact, eligibility, or matchup statistics.


## v0.7.0 active-player selection

- `loggedInPlayer` tracks the current client account.
- `currentPlayer` is the player whose statistics are currently displayed.
- Search is exact and limited to the active client `platformId`.
- Each region/player profile has isolated scan state and statistics.
- Switching player requests safe pause before changing the active profile.

## v0.8.0 Ranked Scope

Supported ranked scopes:

- `SOLO_DUO` -> queue 420
- `SOLO_DUO_AND_FLEX` -> queues 420 and 440

The selected scope is stored per player profile. Match facts remain global and queue-agnostic; the current scope is applied when scanning, aggregating statistics, and opening the match list.

Season scan state is isolated by scope through distinct `stage_key` values, while legacy `stage_key='ALL'` remains readable as the previous solo/duo-only state.
