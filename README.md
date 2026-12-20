# FlayerBot

由大语言模型驱动的 Minecraft 机器人：在游戏聊天里用自然语言下指令，机器人自己拆成移动、挖掘、合成等动作去执行，并把学到的重要信息记进知识库。附一个纯本地调试模式，不连服务器也能测指令理解和动作生成。

## 功能

- **AI 驱动**：接 OpenAI 兼容 API 或本地 Ollama；支持移动、挖掘、放置、合成、熔炼、丢弃、装备、热键栏切换、扫描环境、等待、任务队列等动作；复杂指令自动拆成多步。
- **游戏内唤醒**：聊天框输入 `<唤醒词> <指令>` 即可，唤醒词大小写不敏感，只认 `admins` 里的玩家。
- **知识库**：AI 自动把玩家身份、服务器规则、领地权限等记进 `knowledge.json`，查询结果再注入回上下文；另一个模型负责异步审查，过滤死亡记录、成就通知、进出服、闲聊碎片。
- **终端控制**：运行时直接在终端下命令、发言、看状态。
- **调试模式**：`--debug` 起一个本地模拟环境（虚拟坐标、玩家列表、背包、生命值），AI 以为自己身处真实服务器，动作只打日志。

## 文件

```
flayerbot.cjs      主程序（服务器模式 + --debug 模拟模式）
knowmgr.py         知识库维护工具（审查 / 压缩 / 删除 / 搜索）
botconfig.json     配置文件
knowledge.json     知识库数据（运行时生成）
bot.log            运行日志（运行时生成）
```

## 运行

```bash
npm install mineflayer vec3
node flayerbot.cjs           # 连接 Minecraft 服务器
node flayerbot.cjs --debug   # 纯本地模拟，不连服务器
```

需要 Node.js 16+；`knowmgr.py` 另需 Python 3.8+；真实模式还需要一个 OpenAI 兼容的 API Key 或本地 Ollama。调试模式不需要服务器。

## 配置

```json
{
  "api_url": "https://api.openai.com/v1/chat/completions",
  "api_key": "sk-...",
  "server_host": "localhost",
  "server_port": 25565,
  "bot_username": "Xiaohez",
  "server_password": "",
  "model_name": "gpt-4o-mini",
  "api_mode": 1,
  "temperature": 0.3,
  "max_tokens": 2048,
  "admins": ["XiaohezAWA"],
  "wake_word": "Xiaohez"
}
```

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `api_mode` | `1` | `1` = 远程 API，`0` = 本地 Ollama |
| `api_url` / `api_key` / `model_name` | — | 远程接口地址、密钥、模型名 |
| `ollama_url` | `http://localhost:11434/api/chat` | Ollama 地址 |
| `server_host` / `server_port` | `localhost` / `25565` | 目标 Minecraft 服务器 |
| `bot_username` / `server_password` | — | 机器人登录名与密码，无密码留空 |
| `admins` | `[]` | 允许唤醒机器人的玩家列表 |
| `wake_word` | 用户名 | 唤醒词 |
| `temperature` / `max_tokens` | `0.3` / `2048` | 模型参数 |
| `review_threshold` / `review_batch_size` | `3` / `5` | 累积多少条聊天触发审查、每批几条 |
| `chat_cooldown_ms` / `max_chat_history` | `1500` / `50` | 发言冷却、聊天历史保留上限 |
| `max_knowledge_inject` | `15` | 每次注入 prompt 的知识条数 |
| `dig_default_distance` / `dig_max_count` | `10` / `128` | 挖掘默认搜索半径、单次上限 |
| `wait_max_ms` | `10000` | `wait` 动作最长毫秒 |

## 终端命令

| 命令 | 说明 |
| --- | --- |
| `chat <消息>` | 以机器人身份发言 |
| `move <front/back/left/right> [格数]` | 前后左右移动 |
| `turn <left/right> [角度]` | 转动视角（默认 90°） |
| `look <up/down/straight>` | 抬头 / 低头 / 平视 |
| `hotbar <0-8>` | 选择热键栏物品 |
| `jump` / `sneak [on/off]` | 跳跃 / 潜行 |
| `status` | 位置、生命、饥饿、背包 |
| `stop` / `clear` / `quit` / `help` | 停止任务 / 清屏 / 退出 / 帮助 |

非命令输入会当作玩家消息直接交给 AI。`--debug` 下另有三条：`inject <玩家> <消息>` 模拟某玩家说话、`debug_ai <消息>` 绕过唤醒词直接问、`position` 查看模拟坐标。

## 知识库维护

```bash
python knowmgr.py --show                # 查看
python knowmgr.py --review --compress   # AI 审查 + ID 压缩重排
python knowmgr.py --review --dry-run    # 只预览，不删除
python knowmgr.py --search "关键词"
python knowmgr.py --delete 5 12 33
```

审查每批送 5 条给独立模型判断：死亡记录、成就、进出服、闲聊删掉；身份权限、规则约定、有用发现保留。删除后 ID 自动重排为 1~N。

## 日志

日志同时输出到终端和 `bot.log`，用 ANSI 颜色分级：INFO（青）、OK（绿）、WARN（黄）、ERR（红）、CHAT（紫）、ACT（蓝）、DEBUG（灰）。