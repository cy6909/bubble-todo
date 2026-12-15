# Bubble Todo · 极简多栏桌面待办便签

<p align="center">
  <strong>简体中文</strong> | <a href="./README.en.md">English</a>
</p>

> 一款 **极低内存占用、无内存泄漏、极简且有温度** 的 Windows 横向多栏悬浮待办便签系统，原生内置 **纯 Rust MCP Server（支持 `stdio` 与 `Streamable HTTP`）**，让 AI 助手能够实时读写你的桌面待办、按日期检索已完成与未完成记录、做每日小结并追踪临期风险。

基于 **Tauri 2 + React 18 + TypeScript + Tailwind CSS + Framer Motion + SQLite (WAL)** 构建。

---

## 核心特性

- **无边框透明置顶、最小化留桌、关闭策略 & 系统托盘快捷设置**
  - 一键窗口置顶（Always on Top）、八方向自由拉伸并持久化位置与尺寸、全局快捷键 `Alt + Space` 瞬时唤出并聚焦快录栏；内置 Windows 单实例互斥锁，重复启动自动唤醒已有窗口不产生多开。
  - **最小化缩小到托盘、待办依然留在桌面（v0.5.0）**：点击顶栏最小化圆点、系统最小化热键或右键托盘「最小化到托盘（保留桌面待办）」，窗口立即从 Windows 任务栏隐藏并收起顶栏外壳，但**浮动待办卡片依然常驻在桌面上可见**；再次按 `Alt + Space`、左键托盘图标、点击「+ 录入待办」或直接打字即可唤醒工具栏与任务栏图标。
  - **灵活关闭策略**：点击关闭按钮或 `Alt + F4` 时可自由选择 **「缩小到系统托盘」** 或 **「直接关闭退出」**（默认弹窗询问并支持「记住我的选择」），随时可在设置或右键系统托盘切换。
  - **右键系统托盘快捷菜单**：右键托盘图标即可快速开关 **开机自启动**、**窗口置顶**、**倒计时微光提醒**、**独立「同事便签」副窗口**，切换 **浅色/深色主题**、设置 **关闭窗口时行为**、最小化到托盘并保留桌面待办或打开系统设置。
  - **三态可见性流转（活跃态 ↔ 隐藏态 ↔ 深度隐藏态）**：
    - **严格焦点感知防卡锁**：快录输入框内有活跃光标且窗口聚焦时**永不自动隐藏**；切换到其他 Windows 应用或移开鼠标后，按设定时长（默认 `5s`，可调 `3s～60s`）可靠进入「隐藏态」。
    - **隐藏态不误展开 & 紧凑可调宽**：隐藏态自动隐去顶栏、输入框与外框，仅保留紧凑卡片列（默认 `230px`，支持拖动列右边缘或滑块在 `160px～460px` 自由调宽并持久化），顶部常驻可拖拽「+ 录入待办」防丢失胶囊；鼠标划过、拖拽或勾选卡片均保持在隐藏态，只有按快捷键、直接键入文字或点击胶囊才会恢复活跃态。
    - **深度隐藏与指向高亮**：隐藏态长时间无触碰（默认 `10s`，可调 `3s～120s`）自动淡入「深度隐藏态」（不透明度 `10%～55%` 可调）；鼠标划过卡片时平滑回升至「隐藏态」并高亮当前指向卡片。
- **100% 实心不透明度 & Bubble Score 动态冒泡排序**
  - 采用实底色板消除双层半透发虚，支持 `30%～100%` 精细调节与一键 **「100% 完全不透明」**。
  - 每栏内任务按 `Score = W_priority + W_urgency + W_deadline` 实时冒泡排序，配合 Framer Motion 物理弹簧上浮/沉底，并分层映射卡片不透明度：
    - **临期 / 逾期 / P0 高紧急**：强力置顶，不透明度 `97%～100%`；
    - **P1 / 中高优**：居中上部，不透明度 `88%～94%`；
    - **P2 / P3 普通**：居中下部，不透明度 `70%～84%`；
    - **已完成（Done）**：删除线并自动沉底，不透明度 `32%`（悬停恢复 `92%` 便于查看或撤销）。
- **横向多栏自动分池 + `#` / `!` / `@` / `&` 键盘候选 + 自动新建分类与负责人**
  - 预设 `工作`、`研发排障`、`个人`、`Inbox` 四栏，支持自定义标签/关键词自动路由规则、跨栏拖拽锁定（`manual_pool = 1`）以及点击卡片栏内原地纵向展开编辑 Markdown 备注。
  - 快录栏输入 `#`、`!`、`@`、`&` 自动弹出候选菜单（`↑`/`↓` 选择，`Enter`/`Tab` 确认）：输入全新的 `#分类名` 提交时自动新建独立分类栏；输入 `&负责人`（也支持 `owner:负责人` / `负责人:负责人`）指定任务负责人，不填则默认为 **「自己」**，输入不存在的姓名提交时自动新增负责人，并在有多个负责人时于泳道顶部出现一键 **负责人快速筛选条**。
- **全新「按日期」滑轮时间轴 + 月历标点视图 & 完整已完成历史（v0.5.0）**
  - **顶部滑轮日期条**：在「我的待办」旁新增常驻 **「按日期」** 标签页，展示连续可滑动的日期滚轮。支持 **鼠标左右拖动** 或 **`Ctrl + 鼠标滚轮` 横向流畅滑动**（已屏蔽 WebView 缩放干扰），单击任意日期即可查看当天的全部待办（**包含此前已完成的待办记录**）。
  - **有待办日期原点标识 & 相邻日历表**：日期滑轮上与右侧弹出的交互式 **月历表** 中，凡存在未完成待办或已完成记录的日期均自动标有 **彩色圆点** 标识（区分有待办与仅已完成）；点击滑轮旁日历图标即可一键跨越任意年月并跳转到目标日期。
  - **永久保留已完成记录，全面取代夜间快照**：自 `v0.5.0` 起已移除冗余的每日快照与夜间自动清理逻辑，所有历史已完成待办均永久按日期沉淀在「按日期」视图中（旧版本快照内的历史已完成任务也会在升级启动后自动恢复至主表），日常回顾更直观。
- **内置「同事待办」便签页、隐藏态页签切换 & 独立悬浮「同事便签」副窗口**
  - **统一同事待办便签页**：主窗口内置常驻 **「同事待办」** 便签页，自动把本机通过 `&负责人` 指派给其他同事的待办按同事一人一栏横向铺开（支持拖拽卡片跨栏改派负责人、点栏头 `+` 快速指派），同时将局域网已连接的同事实时看板同屏嵌入展示。
  - **隐藏态极简页签切换 & 隐藏态可滑动日期栏**：进入隐藏态 / 深度隐藏态后，顶部悬浮胶囊旁保留极简页签切换条（`我的` / `日期` / `同事` / 局域网同事页签），切换至「日期」后在标签切换条与待办卡片之间常驻浮动日期滑轮栏（鼠标左右拖拽 / `Ctrl+滚轮` / 日历表点选），不退出隐藏态即可随时翻查每日待办。
  - **日期滑轮右上角标点 & 独立悬浮「同事便签」副窗口**：日期滑轮格子右上角标有彩色状态圆点（有待办 / 仅已完成）；点击标签栏 **「独立同事便签」** 或右键系统托盘勾选 **「独立『同事便签』副窗口」**，即可弹出第二张独立桌面便签与主窗口并排常驻——**完全复用同一套置顶、八方向拉伸位置记忆、活跃态 ↔ 隐藏态 ↔ 深度隐藏态、阶梯倒计时微光动效（流光转动 `orbit` / 柔和呼吸灯 `breathe` + 最后 5 分钟秒级倒计时 + 深度隐藏短暂提亮）以及 `ICoreWebView2_19` 低内存档位**，关闭副窗口不影响主便签运行，下次启动自动还原双窗口布局。
- **局域网同事匹配、可重命名多标签页 & 仅展示态负责人别名**
  - 内置独立局域网协作服务（默认 TCP `17892` + UDP 局域网广播发现 `17893`，与本机 MCP 环回端口隔离），支持 6 位配对码校验与 **「仅查看 / 允许协作写入」** 双向权限控制；同网段自动发现同事设备，亦支持手动输入 `IP:端口 + 配对码` 直连。
  - 连接后的同事看板以 **顶部标签页** 呈现在「我的待办」旁，支持单击切换、双击/图标随时自由重命名、在线状态指示与静默态实时同步，方便把跨同事交互任务集中管起来。
  - **视角色自适应 + 仅展示态别名（实际数据零篡改）**：查看同事标签页时，同事库中存储的 `"自己"` 默认自动按该同事的昵称显示（避免与本人混淆），并支持全局或按同事标签页自定义任意负责人的展示别名及 3 种展示模式（**仅显示别名 / 别名（原名） / 仅显示原名**），悬停胶囊随时查看实际存储原值，绝不改动远端或本地实际存储的 `assignee` 字段。
- **增强版 `due:` / `due-` 双模式精准设时**
  - 行内快录支持 `due:18:00`、`due 18:30`、`due:1830`、`due:18:30:00`（纯时间自动绑定今日，过点可一键顺延至明天）以及 `due:+30m`、`due:+2h`、`due:明天10:00`。
  - 键入 `due-` 即刻弹出悬浮日历与精确到秒（`HH:MM:SS`）的时间选择器。
- **全任务通用可配置阶梯倒计时微光动效提醒**
  - 提供 **✨ 轮廓流光转动（`orbit`）** 与 **💫 柔和呼吸灯（`breathe`）** 两种低干扰纯 GPU 动效（仅在提醒节点播放约 `2.8s`，静默期零帧耗），可在设置中一键预览或逐项调整阈值与频率。
- **双主题实时切换（CSS Variables 零重挂载）**
  - 默认 **柔雾粉彩气泡（Pastel Bubble）**，一键切换 **暮色暖暗夜光（Warm Dusk）**。
- **SQLite WAL 事务持久化与极低内存治理**
  - SQLite WAL + 定期 `wal_checkpoint(PASSIVE/TRUNCATE)` + Rust 单一调度器 + Windows 原生 `ICoreWebView2_19` 低内存档位与 `EmptyWorkingSet` 内存回收。
- **原生 AI / MCP 联动（7 大工具 · 在线实时同步 + 离线兜底）**
  - 安装包自带纯 Rust 单文件 `bubble-todo-mcp.exe`，桌面端运行时通过 `http://127.0.0.1:17890` 秒级同步上屏，桌面未启动时自动直连 SQLite WAL 兜底，无缝衔接各大 AI 客户端。

---

## 下载与安装（Windows 10/11 x64）

前往 [GitHub Releases](https://github.com/cy6909/bubble-todo/releases/latest) 下载最新版本：

1. **推荐：一键安装程序 `BubbleTodo-0.5.1-x64-setup.exe`**
   - 无需管理员权限，默认安装至当前用户目录：`%LOCALAPPDATA%\BubbleTodo\`
   - 同时安装桌面端 `bubble-todo.exe` 与 MCP 服务端 `bubble-todo-mcp.exe`，并自动创建开始菜单与桌面快捷方式。
2. **绿色免安装版**：直接下载 `bubble-todo.exe` 与 `bubble-todo-mcp.exe` 放在任意目录即可运行。

> **系统要求**：Windows 10 / Windows 11（64 位），依赖系统自带的 Microsoft Edge WebView2 Runtime（Windows 11 默认内置）。

---

## 日常使用指南

### 1. 极速快录语法

按下全局快捷键 `Alt + Space`（可在设置中修改）唤出窗口并直接输入：

| 语法示例 | 含义 | 说明 |
| --- | --- | --- |
| `#工作` / `#学习` | 分类 / 标签 | 输入 `#` 弹出已有分类候选（`↑/↓` 选，`Enter` 确认）；输入新分类名提交时自动新建独立栏 |
| `!P0` ～ `!P3` | 优先级 | 输入 `!` 弹出候选，`P0` 最高，`P3` 最低（默认 `P2`） |
| `@高` / `@中` / `@低` | 紧急度 | 同样支持 `@high` / `@medium` / `@low`，输入 `@` 弹出候选 |
| `&张三` / `owner:张三` | 负责人 | 默认 `"自己"`；输入 `&` 弹出已有负责人候选，输入新姓名提交时自动新增（独立 `&` 前后带空格如 `A & B` 不会误触发） |
| `due:18:00` / `due 1830` | 今日截止时间 | 纯时间默认绑定今天；若已超过当前时间，预览胶囊支持一键顺延至明天 |
| `due:+30m` / `due:+2h` | 相对截止时间 | 支持分钟 `m`、小时 `h`、天 `d` 及 `due:明天10:00` |
| `due-` | 交互式日历选时 | 键入 `due-` 弹出年月日 + `HH:MM:SS` 精准时间选择器 |

**组合示例**：

```text
评审 Q2 产品迭代方案 #工作 !P0 @高 &张三 due:18:30
排查接口超时日志 #研发排障 !P0 @高 &李四 due:+45m
整理本月阅读清单 #学习 !P2 due-
```

### 1.5 局域网同事匹配与仅展示态负责人别名

1. **开启共享并配对**：点击顶部标签栏右侧的 **「+ 局域网匹配同事」** 打开协作抽屉，在 **「局域网匹配」** 中开启「允许同局域网发现并连接我的待办」，可自定义本机对外展示名称、复制 6 位配对码并决定是否开启「允许对方协作新增/修改/完成任务」（默认只读更安全）。
2. **自动发现或手动连接**：点击 **「扫描局域网」** 自动列出同网段已开启共享的同事设备，填入对方 6 位配对码即可添加；若跨子网或公司交换机屏蔽广播，可直接在下方手动输入 `IP:端口` 与配对码直连。
3. **标签页管理与重命名**：连接成功后，顶部自动出现该同事的标签页，单击切换即可查看其多栏待办框；双击标签名或点击重命名图标可按个人习惯随时改名。
4. **自定义负责人展示别名（不改变实际值）**：点击同事标签上的 `👤` 图标或打开 **「同事标签与别名」**，可单独设定该同事的 `"自己"` 在你电脑上显示成什么名字（例如显示为「张三（前端）」），也可为其他负责人配置局部或全局展示别名，并切换「仅显示别名 / 别名（原名） / 仅显示原名」。无论怎么改显示名称，数据库与对方看板里实际存储的 `assignee` 值均保持原样不变。
5. **独立悬浮「同事便签」副窗口与隐藏态快速切换**：点击标签栏右侧 **「独立同事便签」**（或右键托盘菜单勾选）即可在桌面上并排开启第二张专门管理同事待办的悬浮便签，享有与主窗口完全一致的自动隐藏/深度隐藏、倒计时呼吸灯/流光微光提醒、实时双向同步与位置记忆；即使在主窗口隐藏态下，也可通过顶部极简胶囊一键在 `我的` / `同事` / 局域网同事间切换。

### 2. 三态隐藏与交互技巧

- **进入隐藏态**：切到其他软件或移开鼠标静置超过设定秒数（默认 `5s`）自动隐藏外壳，仅保留紧凑待办卡片与顶部悬浮录入胶囊；输入框有光标且窗口处于聚焦状态时**永不隐藏**。
- **隐藏态操作**：直接拖拽卡片换栏、勾选完成、拖动卡片列右边缘调宽，**均不会误触展开顶栏**。
- **进入深度隐藏态**：隐藏态下鼠标不触碰超过设定秒数（默认 `10s`）自动进一步淡化；鼠标滑过任意卡片即恢复隐藏态并高亮指向项。
- **唤回活跃态**：按 `Alt + Space`、点击顶部「+ 录入待办」胶囊，或在窗口获得焦点时直接打字。
- **原地编辑备注**：单击任意待办卡片，在所属栏内纵向展开编辑 Markdown 备注、优先级、紧急度、分池与截止时间（支持精确到秒）。

### 3. 可调式多阶段倒计时微光动效提醒

所有设置了截止时间的未完成任务（不限优先级）均会在临近截止时自动触发非侵入式微光动效（可在「设置 → 倒计时微光动效提醒」中开关、切换 `orbit` 流光转动 / `breathe` 柔和呼吸灯、一键预览或自定义全部参数）：

| 阶段 | 默认触发范围 | 默认提醒频率 | 卡片显示行为 |
| --- | --- | --- | --- |
| **预警期** | P0 提前 `30m` / P1 `20m` / P2 `15m` / P3 `10m` 起 | 每 `5 分钟`（`300s`） | 柔和琥珀/暖光脉冲 |
| **阶段 1** | 剩余 `≤ 10 分钟` | 每 `1 分钟`（`60s`） | 温润橙光脉冲 |
| **阶段 2** | 剩余 `≤ 5 分钟` | 每 `30 秒` | 亮珊瑚光脉冲 + **开启秒级倒计时**（如 `剩余 4m32s`） |
| **最后冲刺** | 剩余 `≤ 1 分钟` | 每 `10 秒` | 鲜红光脉冲 + 秒级倒计时（如 `剩余 45s`） |
| **已超期** | 剩余 `≤ 0 秒` | 恢复每 `1 分钟`（`60s`） | 持续温和提醒，直至改期或标记完成才结束 |

> 处于「深度隐藏态」时，触发微光提醒只会对当前到期卡片短暂提亮约 `2.8s`，不会打扰其他区域或强抢窗口焦点。

---

## MCP Server 配置与 AI 使用指南

Bubble Todo 配套提供纯 Rust 编写的独立 MCP Server（`bubble-todo-mcp.exe`），遵循 Model Context Protocol（JSON-RPC 2.0）规范，同时支持 **`stdio`** 与 **`Streamable HTTP`** 两种传输协议。

### 工作原理（在线实时同步 + 离线 SQLite 兜底）

```text
AI 客户端 (Claude / Cursor / Antigravity / Windsurf / Cline / 自定义 Agent)
        │
        ├── stdio 或 Streamable HTTP (POST /mcp)
        ▼
  bubble-todo-mcp.exe
        │
        ├── [优先] 桌面端运行中 ──▶ http://127.0.0.1:17890/api/* ──▶ 桌面 UI 秒级冒泡上屏
        └── [兜底] 桌面端未启动 ──▶ 直连 SQLite (WAL) 本地数据库 ──▶ 下次打开桌面端自动呈现
```

- **默认程序路径**（通过一键安装程序安装后）：
  ```text
  %LOCALAPPDATA%\BubbleTodo\bubble-todo-mcp.exe
  ```
  展开后通常为：`C:\Users\<你的用户名>\AppData\Local\BubbleTodo\bubble-todo-mcp.exe`（如果你使用的是绿色便携版，替换为你的实际存放路径即可）。
- **默认数据库路径**：
  ```text
  %LOCALAPPDATA%\bubble-todo\bubble-todo.db
  ```
  桌面端与 MCP Server 默认共享同一份 SQLite (WAL) 文件，无需额外配置数据库路径。

> **快捷提示**：你也可以在 Bubble Todo 桌面端点击顶栏的 **「AI 小结（✨）」→「MCP 接入」** 标签页，直接查看当前运行端口、实际 SQLite 路径并一键复制 JSON 配置。

---

### 方式 A：`stdio` 模式配置（推荐，适合绝大多数本地 AI 客户端）

在 JSON 配置中请将 `<YourUsername>` 替换为你的 Windows 用户名（注意 Windows 路径使用双反斜杠 `\\` 或正斜杠 `/`）。

#### 1. Claude Desktop
编辑 `%APPDATA%\Claude\claude_desktop_config.json`：

```json
{
  "mcpServers": {
    "bubble-todo": {
      "command": "C:/Users/<YourUsername>/AppData/Local/BubbleTodo/bubble-todo-mcp.exe",
      "args": []
    }
  }
}
```

保存后重启 Claude Desktop 即可在工具列表中看到 `bubble-todo` 的 7 个工具。

#### 2. Cursor
在全局配置 `~/.cursor/mcp.json` 或项目内 `.cursor/mcp.json` 中添加：

```json
{
  "mcpServers": {
    "bubble-todo": {
      "command": "C:/Users/<YourUsername>/AppData/Local/BubbleTodo/bubble-todo-mcp.exe",
      "args": []
    }
  }
}
```

#### 3. Antigravity / Windsurf / Cline / 通用 MCP 客户端
在对应客户端的 MCP 配置文件（如 `mcp_config.json` / `cline_mcp_settings.json`）中加入：

```json
{
  "mcpServers": {
    "bubble-todo": {
      "command": "C:/Users/<YourUsername>/AppData/Local/BubbleTodo/bubble-todo-mcp.exe",
      "args": []
    }
  }
}
```

#### 4. Claude Code CLI
在终端直接运行一条命令完成注册：

```powershell
claude mcp add bubble-todo -- "C:\Users\<YourUsername>\AppData\Local\BubbleTodo\bubble-todo-mcp.exe"
```

---

### 方式 B：`Streamable HTTP` 模式配置（适合 HTTP 客户端、多 Agent 共享或脚本联动）

1. **启动 MCP HTTP 服务**（默认监听 `127.0.0.1:17891`）：

```powershell
& "$env:LOCALAPPDATA\BubbleTodo\bubble-todo-mcp.exe" --http 127.0.0.1:17891
```

启动后可访问健康检查确认运行正常：
- 健康检查：`GET http://127.0.0.1:17891/health`
- MCP 端点：`POST http://127.0.0.1:17891/mcp`

2. **在支持 Streamable HTTP 的 AI 客户端中配置**：

```json
{
  "mcpServers": {
    "bubble-todo-http": {
      "url": "http://127.0.0.1:17891/mcp"
    }
  }
}
```

#### 命令行参数与环境变量（可选）

| 参数 / 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `--http [host:port]` | （不传则走 `stdio`） | 启用 Streamable HTTP 模式，省略地址默认 `127.0.0.1:17891` |
| `--db <path>` / `BUBBLE_TODO_DB_PATH` | `%LOCALAPPDATA%\bubble-todo\bubble-todo.db` | 自定义 SQLite 数据库路径（桌面端与 MCP 均可识别） |
| `--api-url <url>` / `BUBBLE_TODO_API_URL` | `http://127.0.0.1:17890` | MCP 连接桌面端实时同步接口的地址 |
| `BUBBLE_TODO_API_PORT` | `17890` | 桌面端监听的本地同步 API 端口（仅绑定 `127.0.0.1`） |
| `BUBBLE_TODO_LAN_PORT` | `17892` | 局域网同事协作 HTTP 服务端口（仅在开启局域网共享时放行配对请求） |
| `BUBBLE_TODO_DISCOVERY_PORT` | `17893` | 局域网 UDP 广播自动发现端口 |

---

### 7 大 MCP 工具完整清单

| Tool 名称 | 功能描述 | 常用参数 |
| --- | --- | --- |
| `list_tasks` | 查询待办列表（支持按 `date` 查看当日已完成与未完成历史，按 Bubble Score 冒泡权重降序） | `status` (`todo`/`done`/`all`), `date` (`YYYY-MM-DD`), `pool_id`, `tag`, `priority`, `urgency`, `assignee`, `overdue_only`, `query` |
| `create_task` | 创建新待办并自动分池与自动建负责人，桌面运行中实时冒泡上屏 | `title` (必填), `description`, `priority`, `urgency`, `assignee` (默认 `"自己"`), `tags`, `pool_id`, `manual_pool`, `deadline_at` (ISO-8601), `remind_before_minutes` |
| `update_task` | 局部修改标题、Markdown 备注、负责人、优先级、截止时间或分池 | `id` (必填), `title`, `description`, `status`, `priority`, `urgency`, `assignee`, `tags`, `pool_id`, `manual_pool`, `deadline_at` (`null` 可清除) |
| `complete_task` | 标记待办完成（变淡沉底）或撤销完成（重新冒泡） | `id` (必填), `completed` (`true`/`false`) |
| `get_daily_summary_context` | 获取当日完整复盘上下文（今日完成、新增、到期、逾期、高优停滞与各池统计） | 无 |
| `get_deadline_alerts` | 按紧迫度获取未来 N 小时临期与已逾期告警清单 | `within_hours` (默认 `24`) |
| `manage_pools` | 查询、新增、更新或删除横向分池及自动匹配规则 | `action` (`list`/`create`/`update`/`delete`), `id`, `name`, `color`, `match_tags`, `match_keywords`, `sort_order` |

---

### AI 实战用法与 Prompt 示例

配置好 MCP 后，你可以直接用自然语言指挥 AI 操作你的桌面便签：

1. **把会议纪要 / 聊天记录直接拆成桌面冒泡待办**
   > “把下面这段会议纪要里的行动项拆成待办写进 Bubble Todo，今天下班前要交的设为 P0 高紧急并带截止时间，自动按工作和研发排障分池。”
   > *AI 会自动调用 `create_task`，卡片会立刻在你的桌面上冒泡浮出。*

2. **生成每日工作小结与明日聚焦建议**
   > “读取我今天 Bubble Todo 的待办进展，帮我写一份简洁的今日复盘与明日 TOP 3 聚焦建议。”
   > *AI 会调用 `get_daily_summary_context` + `get_deadline_alerts`，生成结构化今日复盘。*

3. **临期风险巡检与自动改期**
   > “检查未来 4 小时内要到期和已经逾期的任务，把 P2 以下且今天做不完的统一顺延到明天上午 10:00，并补充备注。”
   > *AI 会调用 `get_deadline_alerts(within_hours=4)`，再按你的确认批量调用 `update_task`。*

4. **按日期检索任意一天的完成记录做周报**
   > “查询我过去一周各天的 Bubble Todo 任务与完成记录（包含已完成项），整理本周交付清单并总结容易拖延的事项。”
   > *AI 会调用 `list_tasks(date="YYYY-MM-DD", status="all")` 精准拉取每天的完成记录与未完成任务。*

5. **动态整理分类池规则**
   > “在 Bubble Todo 里帮我新建一个『学习』分池，主题色用 `#9B8EC7`，自动匹配标签『学习、阅读』和关键词『课程、笔记』。”
   > *AI 会调用 `manage_pools(action="create", ...)`，桌面立即多出一栏。*

---

## 目录结构

```text
bubble-todo/
├── README.md                       # 简体中文说明（含详细 MCP 接入指南）
├── README.en.md                    # English Documentation & MCP Guide
├── installer/
│   └── bubble-todo.nsi             # 自包含 Windows NSIS 安装脚本（打包桌面端 + MCP）
├── src/                            # React 18 + TS + Tailwind + Framer Motion 前端
│   ├── styles/tokens.css           # 双主题 CSS Variables（pastel-bubble / warm-dusk）
│   ├── styles/globals.css          # 卡片实底样式与纯 GPU orbit / breathe 倒计时微光动效
│   ├── lib/dueParser.ts            # 行内语法（# / ! / @ / & / due: / due-）与候选触发器解析
│   ├── lib/assignee.ts             # 视角自适应与仅展示态负责人别名解析器（不改存储原值）
│   ├── lib/colleagues.ts           # 「同事待办」统一聚合引擎（本机 &负责人 分栏 + 局域网同事嵌入）
│   ├── lib/dateView.ts             # 「按日期」滑轮/月历聚合与历史已完成保留逻辑
│   ├── lib/bubble.ts               # Bubble Score 权重排序与分层不透明度映射
│   ├── lib/reminderPulse.ts        # 全任务通用阶梯倒计时微光调度引擎
│   ├── hooks/useIdleAmbient.ts     # 焦点感知 + 三态可见性状态机
│   ├── hooks/useCountdownPulse.ts  # 倒计时微光脉冲与最后 5 分钟秒级计时 Hook
│   └── components/                 # TopBar / WorkspaceTabs / QuickCapture / Swimlane / TaskCard / LanPeersDrawer / Drawers
└── src-tauri/                      # Rust Cargo Workspace
    ├── src/                        # Tauri 2 桌面壳、单实例互斥锁、系统托盘、本地 HTTP API、局域网发现与协作服务（lan.rs）
    └── crates/
        ├── core/                   # bubble-todo-core：SQLite (WAL)、自动分池、按日筛选与冒泡评分
        └── mcp/                    # bubble-todo-mcp：纯 Rust 独立 MCP Server（stdio / Streamable HTTP）
```

---

## 源码构建指南

### 前端开发与单测

```bash
npm install
npm run test
npm run build
```

### Rust 核心与 MCP 集成测试

```bash
cd src-tauri
cargo test -p bubble-todo-core
cargo test -p bubble-todo-mcp
```

### Windows 原生构建

需要已安装 Node.js 20+、Rust（`x86_64-pc-windows-msvc`）与 Visual Studio C++ Build Tools：

```powershell
npm install
npm run build
npx tauri build --no-bundle
cd src-tauri
cargo build --release -p bubble-todo-mcp
```

### Linux x86_64 交叉编译 Windows 产物（`cargo-xwin` + `makensis`）

```bash
npm install
npm run build
# 1. 构建桌面端 Windows 二进制
npx tauri build --no-bundle --runner cargo-xwin --target x86_64-pc-windows-msvc
# 2. 构建独立 MCP Server Windows 二进制
cd src-tauri && cargo xwin build --release -p bubble-todo-mcp --target x86_64-pc-windows-msvc
# 3. 使用 NSIS 打包自包含安装程序（同时包含桌面端与 MCP）
mkdir -p ../releases
cp target/x86_64-pc-windows-msvc/release/bubble-todo.exe ../releases/
cp target/x86_64-pc-windows-msvc/release/bubble-todo-mcp.exe ../releases/
cd ../installer && makensis bubble-todo.nsi && mv BubbleTodo-*-x64-setup.exe ../releases/
```

---

## 内存表现参考（Windows 11 + WebView2）

- **Rust 主进程（`bubble-todo.exe`）**：私有工作集约 `2.1 MB ～ 2.4 MB`
- **非 GPU 进程合计**：静态常驻约 `41 MB ～ 47 MB`，连续 200 轮「创建 → 编辑 → 完成 → 删除」压测后约 `52.7 MB`（无单调递增泄漏）
- **隐藏态自动低内存档位**：自动启用 Windows 原生 `ICoreWebView2_19::SetMemoryUsageTargetLevel(LOW)` 并执行 `EmptyWorkingSet`，GPU 进程占用平均下降约 `56%`

---

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源。
