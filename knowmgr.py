#!/usr/bin/env python3
"""
knowmgr.py — FlayerBot 知识库管理工具
功能:
  1. 审查 knowledge.json，删除"废知识"（5条一批，监管身份独立调用AI）
  2. 压缩 ID 空缺（跳过不存在的 ID，重新编号）
  3. 可独立运行

配置: 从 botconfig.json 读取 (api_url + api_key + model_name + api_mode)
"""

import json
import os
import sys
import time
import re
import argparse
import requests

# ── 路径 ──────────────────────────────────────────────
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_FILE = os.path.join(SCRIPT_DIR, "botconfig.json")
KNOWLEDGE_FILE = os.path.join(SCRIPT_DIR, "knowledge.json")

# ── 颜色 ──────────────────────────────────────────────
class C:
    RED    = "\033[91m"
    GREEN  = "\033[92m"
    YELLOW = "\033[93m"
    BLUE   = "\033[94m"
    CYAN   = "\033[96m"
    GRAY   = "\033[90m"
    BOLD   = "\033[1m"
    RESET  = "\033[0m"

def info(msg):    print(f"{C.BLUE}[INFO]{C.RESET} {msg}")
def ok(msg):      print(f"{C.GREEN}[OK]{C.RESET} {msg}")
def warn(msg):    print(f"{C.YELLOW}[WARN]{C.RESET} {msg}")
def err(msg):     print(f"{C.RED}[ERR]{C.RESET} {msg}")
def dim(msg):     print(f"{C.GRAY}{msg}{C.RESET}")

# ── 读取 botconfig.json ───────────────────────────────
def load_config():
    """读取 botconfig.json，返回 {api_url, api_key, model_name, api_mode}"""
    if not os.path.exists(CONFIG_FILE):
        err(f"找不到 {CONFIG_FILE}")
        sys.exit(1)

    try:
        with open(CONFIG_FILE, "r", encoding="utf-8") as f:
            cfg = json.load(f)
    except json.JSONDecodeError as e:
        err(f"botconfig.json 不是合法 JSON: {e}")
        sys.exit(1)

    # 必填检查
    if not cfg.get("api_url"):
        err("botconfig.json 缺少 api_url")
        sys.exit(1)

    return {
        "api_url":  cfg.get("api_url", ""),
        "api_key":  cfg.get("api_key", ""),
        "model":    cfg.get("model_name", "gpt-4o-mini"),
        "mode":     cfg.get("api_mode", 1),
        "temperature": cfg.get("temperature", 0.3),
        "max_tokens":  cfg.get("max_tokens", 2048),
    }

# ── 知识库读写 (兼容旧格式) ────────────────────────
def load_knowledge():
    if not os.path.exists(KNOWLEDGE_FILE):
        return {}
    try:
        with open(KNOWLEDGE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        # 兼容旧格式: 数组
        if isinstance(data, list):
            kb = {}
            for i, entry in enumerate(data):
                val = entry if isinstance(entry, str) else (entry.get("content","") or json.dumps(entry))
                kb[str(i+1)] = val
            return kb
        # 兼容旧格式: {entries: [...]}
        if isinstance(data, dict) and "entries" in data:
            kb = {}
            for i, entry in enumerate(data["entries"]):
                kb[str(i+1)] = entry.get("content","") or json.dumps(entry)
            return kb
        return data
    except json.JSONDecodeError:
        err("knowledge.json 格式错误")
        sys.exit(1)

def save_knowledge(data):
    with open(KNOWLEDGE_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

# ── 调用 LLM 审查一批知识 ───────────────────────────
def review_batch(entries, config):
    """
    entries: list of (id_int, id_str, value)
    返回: list of id_int to DELETE
    """
    lines = []
    for eid, eid_str, val in entries:
        preview = val[:120].replace("\n", " ")
        lines.append(f"  [ID={eid}] {preview}")
    batch_text = "\n".join(lines)

    system_prompt = (
        "你是严格的知识库审查员。判断哪些条目对Minecraft服务器"
        "的长期运行和机器人决策没有价值。\n\n"
        "【应删除】\n"
        "1. 死亡记录 (xxx在xxx地点死亡)\n"
        "2. 成就/进度通知\n"
        "3. 加入/离开通知\n"
        "4. 闲聊碎片 (666/?/好/谢谢)\n"
        "5. 过时临时状态 (xxx正在挖矿)\n"
        "6. 重复或高度相似条目\n\n"
        "【应保留】\n"
        "1. 玩家身份/权限 (VIP/管理员)\n"
        "2. 服务器规则或约定\n"
        "3. 玩家关系或重要事件\n"
        "4. 有用游戏机制发现\n"
        "5. 机器人能力或限制\n\n"
        '只输出JSON: {"delete_ids": [3, 7, 12]}\n'
        '都不用删则输出: {"delete_ids": []}'
    )

    api_url = config["api_url"]
    api_key = config["api_key"]
    model   = config["model"]

    payload = {
        "model": model,
        "max_tokens": 512,
        "temperature": 0.1,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": f"待审查条目:\n\n{batch_text}\n\n输出delete_ids JSON:"}
        ]
    }

    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    try:
        resp = requests.post(api_url, headers=headers, json=payload, timeout=60)
        resp.raise_for_status()
        result = resp.json()
        content = result["choices"][0]["message"]["content"].strip()
    except Exception as e:
        warn(f"API 调用失败: {e}")
        return []

    try:
        m = re.search(r'\{.*\}', content, re.DOTALL)
        if m:
            data = json.loads(m.group())
            return [int(x) for x in data.get("delete_ids", [])]
    except Exception:
        pass

    warn(f"无法解析返回: {content[:200]}")
    return []

# ── 压缩 ID (重新排序，跳过缺失 ID) ────────────────
def compress_ids(knowledge):
    if not knowledge:
        return {}
    entries = []
    for k, v in knowledge.items():
        try:
            entries.append((int(k), v))
        except ValueError:
            entries.append((999999, v))
    entries.sort(key=lambda x: x[0])

    new_kb = {}
    for new_id, (old_id, value) in enumerate(entries, start=1):
        new_kb[str(new_id)] = value
    return new_kb

# ── 显示知识库 ───────────────────────────────────────
def show_knowledge(knowledge):
    if not knowledge:
        dim("(知识库为空)")
        return
    print(f"\n{C.BOLD}知识库内容 (共 {len(knowledge)} 条){C.RESET}")
    print(f"{C.GRAY}{'─'*60}{C.RESET}")
    sorted_keys = sorted(knowledge.keys(), key=lambda x: int(x) if x.isdigit() else 999999)
    for k in sorted_keys:
        val = knowledge[k]
        preview = val[:100].replace("\n", " ")
        if len(val) > 100:
            preview += "..."
        print(f"  {C.CYAN}#{k}{C.RESET}  {preview}")
    print(f"{C.GRAY}{'─'*60}{C.RESET}\n")

# ── 主流程 ──────────────────────────────────────────
def print_help():
    """打印自定义帮助信息"""
    help_text = f"""
{C.BOLD}╔══════════════════════════════════════════════════════════════╗{C.RESET}
{C.BOLD}║              FlayerBot Knowledge Manager v1.0               ║{C.RESET}
{C.BOLD}╠══════════════════════════════════════════════════════════════╣{C.RESET}
{C.BOLD}║ 用法: python knowmgr.py [选项]                              ║{C.RESET}
{C.BOLD}║                                                              ║{C.RESET}
{C.BOLD}║ 选项:                                                        ║{C.RESET}
{C.BOLD}║   -h, --help          显示此帮助信息并退出                   ║{C.RESET}
{C.BOLD}║   -s, --show          查看知识库全部内容 (默认)              ║{C.RESET}
{C.BOLD}║   -r, --review        用 AI 审查知识库，删除无价值条目      ║{C.RESET}
{C.BOLD}║   -c, --compress      压缩知识库 ID (删除后重排 1~N)        ║{C.RESET}
{C.BOLD}║   -rc, --review-compress                                   ║{C.RESET}
{C.BOLD}║                         审查 + 压缩 一步到位                 ║{C.RESET}
{C.BOLD}║   -d, --delete <id...>  删除指定 ID 的知识条目              ║{C.RESET}
{C.BOLD}║   -f, --search <关键词> 搜索知识库中包含关键词的条目        ║{C.RESET}
{C.BOLD}║   -n, --dry-run        审查时只预览，不实际删除             ║{C.RESET}
{C.BOLD}║   -b, --batch <N>      设置审查批大小 (默认 5)             ║{C.RESET}
{C.BOLD}║                                                              ║{C.RESET}
{C.BOLD}║ 示例:                                                        ║{C.RESET}
{C.BOLD}║   python knowmgr.py                          # 显示帮助      ║{C.RESET}
{C.BOLD}║   python knowmgr.py --help                   # 显示帮助      ║{C.RESET}
{C.BOLD}║   python knowmgr.py --show                   # 查看知识库    ║{C.RESET}
{C.BOLD}║   python knowmgr.py --review --compress      # 审查并压缩    ║{C.RESET}
{C.BOLD}║   python knowmgr.py --delete 3 7 12          # 删除 3 条    ║{C.RESET}
{C.BOLD}║   python knowmgr.py --search all2meta        # 搜索玩家     ║{C.RESET}
{C.BOLD}║   python knowmgr.py --dry-run --review       # 预览审查结果 ║{C.RESET}
{C.BOLD}║                                                              ║{C.RESET}
{C.BOLD}║ 配置文件: botconfig.json (与 flayerbot.cjs 共用)            ║{C.RESET}
{C.BOLD}║ 知识库文件: knowledge.json                                  ║{C.RESET}
{C.BOLD}╚══════════════════════════════════════════════════════════════╝{C.RESET}
"""
    print(help_text)

def main():
    parser = argparse.ArgumentParser(
        description="FlayerBot 知识库管理工具 — 审查/压缩/搜索/删除知识条目",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "示例:\n"
            "  python knowmgr.py                        # 显示帮助\n"
            "  python knowmgr.py --show                 # 查看知识库\n"
            "  python knowmgr.py --review --compress    # 审查并压缩\n"
            "  python knowmgr.py --delete 3 7 12        # 删除指定ID\n"
            "  python knowmgr.py --search all2meta      # 搜索关键词\n"
            "  python knowmgr.py --dry-run --review     # 预览审查(不删除)\n"
        )
    )
    parser.add_argument("-s", "--show", action="store_true", help="查看知识库全部内容 (默认)")
    parser.add_argument("-r", "--review", action="store_true", help="AI 审查并删除废知识 (每批5条)")
    parser.add_argument("-c", "--compress", action="store_true", help="压缩 ID (重新编号，跳过缺失)")
    parser.add_argument("-rc", "--review-compress", action="store_true", help="审查 + 压缩 一步到位")
    parser.add_argument("-d", "--delete", nargs="+", metavar="ID", help="删除指定 ID 的知识条目 (可多个)")
    parser.add_argument("-f", "--search", metavar="关键词", help="搜索知识库中包含关键词的条目")
    parser.add_argument("-n", "--dry-run", action="store_true", help="审查时只预览，不实际删除")
    parser.add_argument("-b", "--batch-size", type=int, default=5, metavar="N", help="每次审查条数 (默认5)")
    args = parser.parse_args()

    # 无参数 → 显示帮助 (而非直接 show)
    if len(sys.argv) == 1:
        print_help()
        sys.exit(0)

    # 手动 --help 已由 argparse 自动处理，这里不再重复

    # 加载配置
    config = load_config()
    info(f"配置: {CONFIG_FILE}")
    info(f"API: {config['api_url'][:50]}...")

    # 检查模式
    mode = config.get("mode", 1)
    if args.review and mode == 0:
        warn("当前为 Ollama 模式 (mode=0)，审查需要 API 模式 (mode=1)")
        warn("可在 botconfig.json 设置 api_mode=1 后重试")
        return

    batch_size = args.batch_size
    knowledge = load_knowledge()

    if args.show and not (args.review or args.compress or args.delete or args.search):
        show_knowledge(knowledge)

    if args.search:
        keyword = args.search.lower()
        found = [(k, v) for k, v in knowledge.items() if keyword in v.lower()]
        print(f"\n🔍 搜索 '{args.search}': 找到 {len(found)} 条")
        for k, v in found:
            preview = v[:100].replace("\n", " ")
            if len(v) > 100:
                preview += "..."
            print(f"  {C.CYAN}#{k}{C.RESET}  {preview}")
        print()

    if args.delete:
        deleted_count = 0
        for did in args.delete:
            if did in knowledge:
                deleted_val = knowledge[did][:80]
                del knowledge[did]
                ok(f"  删除 ID={did}: {deleted_val}...")
                deleted_count += 1
            else:
                dim(f"  跳过 ID={did} (不存在)")
        if deleted_count > 0:
            save_knowledge(knowledge)
            ok(f"共删除 {deleted_count} 条")
            # 删除后自动压缩
            knowledge = compress_ids(knowledge)
            save_knowledge(knowledge)
            ok(f"ID 已压缩 (重新编号 1~{len(knowledge)})")
        else:
            info("没有删除任何条目")

    if args.review or args.review_compress:
        if not knowledge:
            info("知识库为空，无需审查")
            return

        # 准备条目 (跳过非数字 key)
        entries = []
        for k in knowledge:
            try:
                entries.append((int(k), k, knowledge[k]))
            except ValueError:
                pass

        entries.sort(key=lambda x: x[0])
        info(f"共 {len(entries)} 条，每批 {batch_size} 条审查..." + (" (预览模式，不实际删除)" if args.dry_run else ""))

        total_deleted = 0
        total_batches = (len(entries) + batch_size - 1) // batch_size

        for i in range(0, len(entries), batch_size):
            batch = entries[i:i+batch_size]
            batch_num = i // batch_size + 1
            info(f"审查第 {batch_num}/{total_batches} 批 ({len(batch)} 条)...")

            delete_ids = review_batch(batch, config)

            for did in delete_ids:
                did_str = str(did)
                if did_str in knowledge:
                    deleted_val = knowledge[did_str][:80]
                    if not args.dry_run:
                        del knowledge[did_str]
                    ok(f"  删除 ID={did}: {deleted_val}...")
                    total_deleted += 1
                else:
                    dim(f"  跳过 ID={did} (不存在，可能已手动删除)")

            # 每批保存一次 (防止中断丢失，dry-run 不保存)
            if not args.dry_run:
                save_knowledge(knowledge)
                time.sleep(0.5)

        if args.dry_run:
            ok(f"预览完成! 建议删除 {total_deleted} 条 (未实际执行)")
        else:
            ok(f"审查完成! 共删除 {total_deleted} 条废知识")

        # 审查后自动压缩 (dry-run 也展示效果)
        new_kb = compress_ids(knowledge)
        if not args.dry_run:
            save_knowledge(new_kb)
        ok(f"ID 已压缩 (重新编号 1~{len(new_kb)})")

    if args.compress and not (args.review or args.review_compress):
        new_kb = compress_ids(knowledge)
        save_knowledge(new_kb)
        ok(f"ID 已压缩 (共 {len(new_kb)} 条, 编号 1~{len(new_kb)})")

    if args.show and (args.review or args.review_compress or args.compress or args.delete):
        knowledge = load_knowledge()
        show_knowledge(knowledge)

if __name__ == "__main__":
    main()
