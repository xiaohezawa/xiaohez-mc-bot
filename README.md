# FlayerBot — Minecraft AI 助手机器人

> 由大语言模型驱动的智能 Minecraft 机器人，支持自然语言交互、自主决策、知识库记忆与离线调试。

---

## ✨ 功能特性

### 🧠 AI 驱动
- 基于大语言模型（OpenAI 兼容 API / Ollama 本地模型）理解玩家自然语言指令
- 支持 20+ 种游戏动作：移动、挖掘、放置、合成、熔炼、丢弃、装备、热键栏切换、扫描环境、等待、任务队列等
- 多轮对话 + 任务分解，复杂指令自动拆分为多步执行
- 温度（temperature）与最大 token 数可在配置文件中调整

### 💬 自然语言交互
- 游戏内聊天唤醒：说 `<唤醒词> <指令>` 即可触发
- 唤醒词大小写不敏感
- 仅返回聊天动作时自动停止递归，防止无限对话循环
- 支持公屏聊天与私聊两种模式

### 📚 知识库系统
- AI 自动记录重要信息到知识库（玩家身份、服务器规则、领地权限等）
- 独立监管模型审查：聊天内容异步入队，每 3 条或 3 秒触发一次 AI 审查
- 自动过滤无价值信息（死亡记录、成就通知、闲聊碎片等）
- 知识库 ID 自动压缩重排，支持手动搜索/删除
- 知识库查询结果自动注入回 AI 上下文，驱动下一步决策

### 🔧 离线调试模式
- `node flayerbot.cjs --debug` 启动纯本地模拟，不连接任何服务器
- 完美复刻 LLM 调用逻辑，AI 以为自己身处真实游戏环境
- 模拟坐标、虚拟玩家列表、虚拟背包/生命值
- 所有动作日志输出，方便调试 prompt 和动作解析
- 不消耗任何 API 额度以外的资源

### 🖥️ 终端控制
- 运行时可直接在终端输入命令控制机器人
- 支持 `chat`、`move`、`turn`、`look`、`hotbar`、`jump`、`sneak`、`status`、`stop`、`help` 等
- 非命令输入自动作为玩家消息注入 AI
- ANSI 颜色日志区分 INFO / OK / WARN / ERR / CHAT / ACT / DEBUG

### 👥 多管理员
- 管理员列表在配置文件中定义，仅管理员可唤醒机器人
- 支持多管理员同时在线

---

## 📁 项目结构

```
flayerbot/
├── flayerbot.cjs      # 主程序（服务器模式 + --debug 模拟模式）
├── knowmgr.py         # 知识库管理工具（审查/压缩/删除/搜索）
├── botconfig.json     # 配置文件
├── knowledge.json     # 知识库数据文件（运行时可自动生成）
├── bot.log            # 运行日志（运行时可自动生成）
└── README.md
```

---

## 🚀 快速开始

### 1. 环境要求

- **Node.js** >= 16
- **Python** >= 3.8（仅 `knowmgr.py` 需要）
- Minecraft 服务器（调试模式不需要）
- 一个 OpenAI 兼容的 API Key（或本地 Ollama）

### 2. 安装依赖

```bash
# 安装 Node.js 依赖
npm install mineflayer vec3

# 或使用安装脚本
chmod +x install.sh && ./install.sh
```

### 3. 配置

编辑 `botconfig.json` （示例）：

```json
{
  "api_url": "https://api.openai.com/v1/chat/completions",
  "api_key": "sk-your-api-key-here",
  "server_host": "localhost",
  "server_port": 25565,
  "bot_username": "Xiaohez",
  "server_password": "123456",
  "model_name": "gpt-4o-mini",
  "api_mode": 1,
  "temperature": 0.3,
  "max_tokens": 2048,
  "admins": ["XiaohezAWA", "admin1", "admin2"],
  "wake_word": "Xiaohez"
}
```

> **配置项说明：**
> - `api_mode`: `1` = 远程 API，`0` = 本地 Ollama
> - `admins`: 允许唤醒机器人的玩家列表
> - `wake_word`: 唤醒词，大小写不敏感

### 4. 启动

```bash
# 正常模式（连接 Minecraft 服务器）
node flayerbot.cjs

# 调试模式（纯本地模拟，不连服务器）
node flayerbot.cjs --debug
```

---

## 🎮 使用方式

### 游戏内唤醒

在 Minecraft 聊天框中输入：

```
Xiaohez 用铁镐向下挖10格石头
Xiaohez 合成一把木镐
Xiaohez 扫描周围看看有什么
Xiaohez 记录知识：……
```

### 终端手动控制

启动后在终端直接输入：

| 命令 | 说明 |
|------|------|
| `help` | 显示帮助 |
| `chat <消息>` | 以机器人身份发言 |
| `move <front/back/left/right> [格数]` | 前后左右移动 |
| `turn <left/right> [角度]` | 转动视角 |
| `look <up/down/straight>` | 抬头/低头/平视 |
| `hotbar <0-8>` | 选择热键栏物品 |
| `jump` | 跳跃 |
| `sneak [on/off]` | 潜行 |
| `status` | 显示位置/生命/饥饿/背包 |
| `stop` | 停止所有任务 |
| `clear` | 清屏 |
| `quit` | 退出程序 |

### 调试模式额外命令

| 命令 | 说明 |
|------|------|
| `inject <玩家> <消息>` | 模拟某玩家发消息给 AI |
| `debug_ai <消息>` | 直接向 AI 发消息（绕过唤醒词） |
| `knowledge` | 查看当前知识库 |
| `position` | 查看模拟坐标 |

---

## 📚 知识库管理

`knowmgr.py` 是独立的知识库维护工具，与 `flayerbot.cjs` 共用同一份 `botconfig.json`。

```bash
# 查看知识库
python knowmgr.py --show

# AI 审查 + 压缩一步到位
python knowmgr.py --review --compress

# 只审查（预览模式，不实际删除）
python knowmgr.py --review --dry-run

# 搜索知识库
python knowmgr.py --search "all2meta"

# 删除指定 ID
python knowmgr.py --delete 5 12 33

# 仅压缩 ID 重排
python knowmgr.py --compress
```

### 审查逻辑

- 每批 5 条发送给独立的 AI 模型
- 判断标准：死亡记录/成就通知/加入离开/闲聊 → 删除；身份权限/规则约定/有用发现 → 保留
- 删除后自动重排 ID 为 1~N
- 跳过不存在的 ID（手动删除也不报错）

---

## ⚙️ 配置项完整列表

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `api_url` | — | API 接口地址 |
| `api_key` | — | API 密钥 |
| `ollama_url` | `http://localhost:11434/api/chat` | Ollama 地址 |
| `server_host` | `localhost` | Minecraft 服务器地址 |
| `server_port` | `25565` | 服务器端口 |
| `bot_username` | — | 机器人登录用户名 |
| `server_password` | — | 服务器密码（无密码留空） |
| `model_name` | — | 模型名称 |
| `api_mode` | `1` | `1`=远程API，`0`=Ollama |
| `temperature` | `0.3` | 模型温度 |
| `max_tokens` | `2048` | 最大输出 token |
| `admins` | `[]` | 管理员玩家列表 |
| `wake_word` | 用户名 | 唤醒词 |
| `review_threshold` | `3` | 触发审查的聊天积累数 |
| `review_batch_size` | `5` | 每批审查条数 |
| `chat_cooldown_ms` | `1500` | 聊天冷却时间 |
| `max_chat_history` | `50` | 聊天历史保留上限 |
| `max_knowledge_inject` | `15` | 注入 prompt 的知识条数 |
| `dig_default_distance` | `10` | 挖掘默认搜索半径 |
| `dig_max_count` | `128` | 单次挖掘上限 |
| `wait_max_ms` | `10000` | wait 动作最大毫秒 |

---

## 🔍 调试模式详解

调试模式用于在不连接服务器的情况下测试 AI 的指令理解和动作生成：

- **模拟坐标**：初始 `(0, 64, 0)`，移动/挖掘时实时更新
- **虚拟玩家**：`XiaohezAWA`、`all2meta`、`78917891`、`Jiyukiller`、`Arenabreakout` 固定在线
- **虚拟背包**：初始含满耐久铁镐、64 个圆石、1 个火把
- **虚拟生命**：100/100，饥饿 20/20
- **动作模拟**：挖掘时 y 坐标逐格下降，遇到 y≤-10 报基岩；移动时计算距离和耗时

```bash
# 启动调试
node flayerbot.cjs --debug

# 模拟玩家唤醒
> inject XiaohezAWA Xiaohez 记录知识：……

# 直接测试 AI
> debug_ai 用铁镐向下挖5格
```

---

## 📝 日志说明

日志同时输出到终端和 `bot.log` 文件，用 ANSI 颜色区分：

| 颜色 | 级别 | 用途 |
|------|------|------|
| 青色 | INFO | 一般信息、配置、状态 |
| 绿色 | OK | 成功操作 |
| 黄色 | WARN | 警告 |
| 红色 | ERR | 错误 |
| 紫色 | CHAT | 聊天消息 |
| 蓝色 | ACT | AI 动作执行 |
| 灰色 | DEBUG | 调试信息 |

---
