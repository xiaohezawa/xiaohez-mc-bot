#!/usr/bin/env node
/* eslint-disable */
/*
 * FlayerBot - Minecraft AI 机器人 (含离线调试模式)
 * 用法:
 *   node flayerbot.cjs         正常连接服务器
 *   node flayerbot.cjs --debug  离线模拟模式 (不连服务器)
 * 配置: botconfig.json (JSON 格式)
 */

'use strict';

// ── 依赖 ──────────────────────────────────────────────
const fs  = require('fs');
const path = require('path');
const readline = require('readline');
const https = require('https');

// ── 启动模式判断 ──────────────────────────────────────
const DEBUG_MODE = process.argv.includes('--debug');

// ── 路径 ──────────────────────────────────────────────
const SCRIPT_DIR    = __dirname;
const CONFIG_FILE   = path.join(SCRIPT_DIR, 'botconfig.json');
const KNOWLEDGE_FILE= path.join(SCRIPT_DIR, 'knowledge.json');
const LOG_FILE      = path.join(SCRIPT_DIR, DEBUG_MODE ? 'debug.log' : 'bot.log');

// ── 仅正常模式需要 mineflayer / vec3 ────────────────
let mineflayer = null;
let Vec3 = null;
if (!DEBUG_MODE) {
  mineflayer = require('mineflayer');
  Vec3 = require('vec3');
}

// ── 日志系统 ──────────────────────────────────────────
const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
function ts() { return new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
function _log(color, level, msg) {
  const s = `[${ts()}] [${level}] ${msg}`;
  console.log(color + '%s\x1b[0m', s);
  try { logStream.write(s + '\n'); } catch {}
}
const logInfo  = (m) => _log('\x1b[36m', 'INFO',  m);
const logOk    = (m) => _log('\x1b[32m', 'OK',    m);
const logWarn  = (m) => _log('\x1b[33m', 'WARN',  m);
const logErr   = (m) => _log('\x1b[31m', 'ERR',   m);
const logChat  = (m) => _log('\x1b[35m', 'CHAT',  m);
const logAct   = (m) => _log('\x1b[94m', 'ACT',   m);
const logSim   = (m) => _log('\x1b[90m', 'SIM',   m);
const logDebug = (m) => { if (DEBUG) _log('\x1b[90m', 'DEBUG', m); };
const logAI    = (m) => _log('\x1b[95m', 'AI',    m);

// ── 读取 botconfig.json ────────────────────────────────
function loadConfig() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
  } catch (e) {
    logErr(`无法读取 ${CONFIG_FILE}: ${e.message}`);
    process.exit(1);
  }
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    logErr(`${CONFIG_FILE} 不是合法 JSON: ${e.message}`);
    process.exit(1);
  }

  // 必填项检查
  const required = ['api_url', 'api_key', 'bot_username'];
  for (const k of required) {
    if (!cfg[k] && cfg[k] !== '') {
      logErr(`botconfig.json 缺少必填项: ${k}`);
      process.exit(1);
    }
  }

  // 默认值填充
  cfg.ollama_url          = cfg.ollama_url || 'http://localhost:11434/api/chat';
  cfg.server_host          = cfg.server_host || 'localhost';
  cfg.server_port          = cfg.server_port || 25565;
  cfg.server_password      = cfg.server_password || '';
  cfg.model_name          = cfg.model_name || 'gpt-4o-mini';
  cfg.api_mode            = cfg.api_mode !== 0 ? 1 : 0;
  cfg.temperature          = cfg.temperature ?? 0.3;
  cfg.max_tokens          = cfg.max_tokens || 2048;
  cfg.admins              = Array.isArray(cfg.admins) ? cfg.admins : [];
  cfg.wake_word            = cfg.wake_word || cfg.bot_username;
  cfg.chat_cooldown_ms     = cfg.chat_cooldown_ms || 1500;
  cfg.max_chat_history      = cfg.max_chat_history || 50;
  cfg.max_knowledge_inject  = cfg.max_knowledge_inject || 15;
  cfg.dig_default_distance  = cfg.dig_default_distance || 10;
  cfg.dig_max_count        = cfg.dig_max_count || 128;
  cfg.wait_max_ms          = cfg.wait_max_ms || 10000;
  cfg.review_threshold      = cfg.review_threshold || 3;
  cfg.review_batch_size      = cfg.review_batch_size || 5;

  return cfg;
}

// ── 配置 & 全局状态 ──────────────────────────────────
const CFG = loadConfig();
const DEBUG = DEBUG_MODE;

const ADMINS    = CFG.admins;
const WAKE_WORD = CFG.wake_word;

const CHAT_COOLDOWN_MS    = CFG.chat_cooldown_ms;
const MAX_CHAT_HISTORY    = CFG.max_chat_history;
const MAX_KNOWLEDGE_INJECT= CFG.max_knowledge_inject;
const DIG_DEFAULT_DISTANCE= CFG.dig_default_distance;
const DIG_MAX_COUNT       = CFG.dig_max_count;
const WAIT_MAX_MS         = CFG.wait_max_ms;
const REVIEW_THRESHOLD    = CFG.review_threshold;
const REVIEW_BATCH_SIZE    = CFG.review_batch_size;

const modeStr = CFG.api_mode ? 'API' : 'Ollama';
if (DEBUG_MODE) {
  logInfo(`[DEBUG模式] 配置完毕 模式:${modeStr} 模型:${CFG.model_name}`);
  logInfo(`[DEBUG模式] 温度:${CFG.temperature} 最大token:${CFG.max_tokens}`);
  logInfo(`[DEBUG模式] 不连接服务器，所有动作为模拟执行`);
} else {
  logInfo(`配置完毕 模式:${modeStr} 模型:${CFG.model_name} 服务器:${CFG.server_host}:${CFG.server_port} 用户:${CFG.bot_username}`);
  logInfo(`配置温度:${CFG.temperature} 最大token:${CFG.max_tokens}`);
}
if (CFG.api_mode && !CFG.api_key) logWarn('API 模式但未提供 API Key (botconfig.json -> api_key)');
if (!CFG.api_mode && !DEBUG_MODE) logInfo(`Ollama 地址: ${CFG.ollama_url}`);

// ── 唤醒词正则 (大小写不敏感) ────────────────────────
const WAKE_REGEX = new RegExp(
  '(?<=^|[^a-zA-Z])' +
  WAKE_WORD.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
  '(?![a-zA-Z])', 'i'
);
function containsWake(text) { return typeof text === 'string' && WAKE_REGEX.test(text); }
function extractWake(text) {
  const m = text.match(WAKE_REGEX);
  if (!m) return '';
  let after = text.substring(m.index + m[0].length).trim();
  after = after.replace(/^[,，。.!?！？、;；:：@\s]+/, '').trim();
  return after;
}

// ── 虚拟玩家列表 (仅 debug 模式使用) ─────────────────
const VIRTUAL_PLAYERS = [
  { name: 'XiaohezAWA',    distance: 999 },
  { name: 'all2meta',      distance: 999 },
  { name: '78917891',      distance: 999 },
  { name: 'Jiyukiller',    distance: 999 },
  { name: 'Arenabreakout', distance: 999 },
];

// ── 模拟状态 (仅 debug 模式使用) ─────────────────────
let simPosition   = { x: 0, y: 64, z: 0 };
let simYaw       = 0;
let simPitch      = 0;
let simHealth    = 20;
let simFood      = 20;
let simHotbar    = 0;
let simSneaking  = false;
let simJumping   = false;
let simInventory = DEBUG_MODE ? [
  { name: 'iron_pickaxe',   count: 1,  durability: '满耐久', slot: 0 },
  { name: 'stone',           count: 64, slot: 1 },
  { name: 'cobblestone',     count: 32, slot: 2 },
  { name: 'oak_log',         count: 16, slot: 3 },
  { name: 'coal',            count: 8,  slot: 4 },
  { name: 'torch',           count: 24, slot: 5 },
  { name: 'crafting_table',  count: 1,  slot: 6 },
  { name: 'iron_ore',        count: 4,  slot: 7 },
  { name: 'dirt',            count: 48, slot: 8 },
] : [];
let simControlStates = {};
let bot = null; // 正常模式: mineflayer bot 实例; debug 模式: null

// ── 知识库 ────────────────────────────────────────────
let knowledgeBase = {};
function loadKnowledge() {
  try {
    if (fs.existsSync(KNOWLEDGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(KNOWLEDGE_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        knowledgeBase = {};
        parsed.forEach((entry, i) => {
          const val = typeof entry === 'string' ? entry : (entry.content || JSON.stringify(entry));
          knowledgeBase[String(i + 1)] = val;
        });
      } else if (parsed.entries) {
        knowledgeBase = {};
        parsed.entries.forEach((entry, i) => {
          knowledgeBase[String(i + 1)] = entry.content || JSON.stringify(entry);
        });
      } else {
        knowledgeBase = parsed;
      }
    }
  } catch { knowledgeBase = {}; }
}
function saveKnowledge() {
  try { fs.writeFileSync(KNOWLEDGE_FILE, JSON.stringify(knowledgeBase, null, 2)); }
  catch (e) { logErr('保存知识库失败: ' + e.message); }
}
function addKnowledge(key, value) {
  const existing = Object.keys(knowledgeBase).map(Number).filter(n => !isNaN(n));
  const nextId = existing.length > 0 ? Math.max(...existing) + 1 : 1;
  knowledgeBase[String(nextId)] = `[${key}] ${value}`;
  saveKnowledge();
  logInfo(`知识库 +${nextId}: ${key}`);
  return nextId;
}
function deleteKnowledge(id) {
  const idStr = String(id);
  if (knowledgeBase[idStr] !== undefined) {
    const val = knowledgeBase[idStr].slice(0, 80);
    delete knowledgeBase[idStr];
    saveKnowledge();
    logInfo(`知识库 -${idStr}: ${val}`);
    return true;
  }
  return false;
}
// 查询知识库: 遍历值，匹配搜索词
function queryKnowledge(keyword) {
  if (!keyword) return [];
  const kw = keyword.toLowerCase();
  const results = [];
  for (const [id, value] of Object.entries(knowledgeBase)) {
    if (value.toLowerCase().includes(kw)) {
      results.push({ id, value });
    }
  }
  return results;
}
loadKnowledge();

// ── 全局状态 ──────────────────────────────────────────
let isProcessingMessage = false;
let lastChatTime = 0;
let chatHistory = [];
let recursionAbortFlag = false;
let consecutiveEmptyActions = 0;
let taskQueue = [];
let taskActive = false;
let reviewQueue = [];
let reviewTimer = null;

// ── HTTP 请求 ────────────────────────────────────────
function httpPost(url, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = {
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers
    };
    const req = https.request(opts, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(data); }
      });
    });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

// ── 调用 LLM (API 模式) ──────────────────────────────
async function callLLM(messages, opts = {}) {
  const body = {
    model: opts.model || CFG.model_name,
    max_tokens: opts.max_tokens || CFG.max_tokens,
    temperature: opts.temperature ?? CFG.temperature,
    messages
  };
  const headers = { 'Content-Type': 'application/json' };
  if (CFG.api_key) headers['Authorization'] = `Bearer ${CFG.api_key}`;
  logAI(`-> API调用 模型:${body.model} temp:${body.temperature} msgs:${messages.length}条`);
  const data = await httpPost(CFG.api_url, headers, body);
  const content = data.choices?.[0]?.message?.content || '';
  logAI(`<- API返回 ${content.length}字符`);
  return content;
}

// ── 调用 LLM (Ollama 模式) ──────────────────────────
async function callOllama(messages) {
  const prompt = messages.map(m => `${m.role}: ${m.content}`).join('\n\n');
  const body = {
    model: CFG.model_name,
    prompt,
    stream: false,
    options: { temperature: CFG.temperature }
  };
  logAI(`-> Ollama调用 模型:${body.model} msgs:${messages.length}条`);
  const data = await httpPost(CFG.ollama_url, { 'Content-Type': 'application/json' }, body);
  const response = data.response || '';
  logAI(`<- Ollama返回 ${response.length}字符`);
  return response;
}

// ── 统一入口 ──────────────────────────────────────────
async function callModel(messages, opts = {}) {
  try {
    return CFG.api_mode ? await callLLM(messages, opts) : await callOllama(messages);
  } catch (e) {
    logErr('LLM 调用失败: ' + e.message);
    return '';
  }
}

// ── 知识审查 (独立监管身份) ──────────────────────────
function queueForReview(chatText, author) {
  reviewQueue.push({ text: chatText, author, time: Date.now() });
  if (reviewQueue.length >= REVIEW_THRESHOLD && !reviewTimer) {
    reviewTimer = setTimeout(() => {
      runKnowledgeReview();
      reviewTimer = null;
    }, 3000);
  }
}

async function runKnowledgeReview() {
  if (reviewQueue.length === 0) return;
  const batch = reviewQueue.splice(0, REVIEW_BATCH_SIZE);
  const texts = batch.map(b => `[${b.author}] ${b.text}`).join('\n');

  const reviewPrompt = `你是知识库审查员。判断哪些聊天内容值得长期保留。

【保留】玩家身份/权限、服务器规则/约定、重要关系、有用发现、机器人能力限制
【丢弃】死亡记录、成就通知、加入/离开、闲聊(666/?/好/谢谢)、临时状态、重复内容

只输出JSON数组，每条: {"text":"原文","reason":"理由"}
无值得保留的输出 []

内容:
${texts}

JSON数组:`;

  const result = await callModel([
    { role: 'system', content: '你是严格的知识库审查员。只输出JSON，不解释。' },
    { role: 'user', content: reviewPrompt }
  ], { temperature: 0.1, max_tokens: 512 });

  if (!result) return;

  try {
    const cleaned = result.replace(/```json|```/g, '').trim();
    const arr = JSON.parse(cleaned);
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (item.text && item.reason) {
        addKnowledge('审查收录', item.text);
      }
    }
    logOk(`审查完成: 收录 ${arr.length} 条`);
  } catch (e) {
    logDebug('审查解析失败: ' + e.message);
  }
}

// ── System Prompt ────────────────────────────────────
function buildSystemPrompt() {
  let inv, pos, health, food;
  if (DEBUG_MODE) {
    inv    = simInventory.map(i => `${i.name}x${i.count}`).join(', ') || '空';
    pos    = `(${simPosition.x},${simPosition.y},${simPosition.z})`;
    health = simHealth;
    food   = simFood;
  } else {
    inv    = bot ? bot.inventory.items().map(i => `${i.name}x${i.count}`).join(', ') || '空' : '未知';
    pos    = bot ? `(${bot.entity.position.x.toFixed(0)},${bot.entity.position.y.toFixed(0)},${bot.entity.position.z.toFixed(0)})` : '未知';
    health = bot ? bot.health?.toFixed(0) : '?';
    food   = bot ? bot.food : '?';
  }

  const kbEntries = Object.entries(knowledgeBase)
    .slice(-MAX_KNOWLEDGE_INJECT)
    .map(([k, v]) => `#${k}: ${v}`)
    .join('\n') || '空';

  let statusExtra = '';
  if (DEBUG_MODE) {
    statusExtra = `当前热键栏: ${simHotbar}\n视角: yaw=${simYaw.toFixed(2)} pitch=${simPitch.toFixed(2)}\n潜行: ${simSneaking}  跳跃中: ${simJumping}\n模式: 离线调试`;
  }

  return `你是 ${CFG.bot_username}，Minecraft 服务器 AI 助手。
管理员: ${ADMINS.join(', ')}

【规则】
- 被叫到名字才回应，闲聊不抢话
- 管理员指令优先
- 诚实说"不知道"，不编造

【状态】
位置: ${pos}
生命: ${health}  饥饿: ${food}
背包: ${inv}
${statusExtra}

【知识库(最近${MAX_KNOWLEDGE_INJECT}条)】
${kbEntries}

【动作 JSON 数组】
1. chat(message) - 聊天
2. command(cmd) - 执行MC命令(/tpa等)
3. move_to(x,y,z) - 走到坐标
4. dig_block(name,count,max_dist,direction) - 挖掘。direction="down"垂直向下
5. place_block(name,x,y,z) - 放置
6. craft(item,count) - 合成
7. smelt(item,count) - 熔炼
8. drop_item(name,count) - 丢弃
9. equip(item,hand) - 装备
10. select_hotbar(slot) - 热键栏0-8
11. open_container(x,y,z) - 打开容器
12. take_from_container(slot,count) - 取物
13. put_to_container(slot,count) - 放物
14. close_container - 关闭
15. scan_surroundings(radius) - 扫描
16. wait(ms) - 等待
17. add_task(steps) - 多步任务
18. stop - 停止
19. knowledge_add(key,value) - 添加知识到知识库
20. knowledge_query(keyword) - 查询知识库

【挖掘】垂直向下: dig_block("stone",64,10,"down") 自动装备最佳镐
【命令】可用/tpa /tpaccept /spawn /home 等，直接发送不预判权限
【知识库】查询时返回匹配结果，你据此决定下一步动作
【停止】收到stop立即停止; 禁止stop后继续动作; 只说话就返回[]

输出: 仅JSON数组, 无动作返回[]`;
}

// ── 解析 AI 输出 ────────────────────────────────────
function parseActions(text) {
  if (!text) return [];
  let actions = [];
  try {
    const m = text.match(/\[[\s\S]*\]/);
    if (m) actions = JSON.parse(m[0]);
  } catch {}
  if (actions.length === 0) {
    try {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) actions = [JSON.parse(m[0])];
    } catch {}
  }
  // 统一字段名: AI 可能返回 {action:"xxx"} 或 {type:"xxx"}，统一为 type
  return actions.map(a => {
    if (a.action && !a.type) { a.type = a.action; delete a.action; }
    return a;
  });
}

// ── 模拟动作执行 (仅 debug 模式调用) ────────────────
async function executeActionSimulated(action) {
  const type = action.type;
  logAct(`> 动作: ${type} ${JSON.stringify(action).slice(0,120)}`);

  switch (type) {

    case 'knowledge_add': {
      const key = action.key || 'AI录入';
      const value = action.value || action.content || '';
      if (!value) { logWarn('knowledge_add 缺少 value'); return false; }
      const id = addKnowledge(key, value);
      logSim(`知识库新增 ID:${id} 键:"${key}"`);
      return true;
    }

    case 'knowledge_query': {
      const keyword = action.keyword || action.key || '';
      if (!keyword) { logWarn('knowledge_query 缺少 keyword'); return false; }
      const results = queryKnowledge(keyword);
      logSim(`知识库查询 "${keyword}": ${results.length} 条匹配`);
      for (const r of results.slice(0, 5)) {
        logSim(`   #${r.id}: ${r.value.slice(0, 80)}`);
      }
      return { type: 'knowledge_result', keyword, results };
    }

    case 'chat': {
      const msg = action.message || '';
      logChat(`[${CFG.bot_username}] ${msg}`);
      return true;
    }

    case 'command': {
      const cmd = action.command || '';
      const banned = ['/swap','/hotbar','/pick','/hand','/offhand','/mainhand','/menu'];
      if (banned.some(b => cmd.startsWith(b))) {
        logWarn(`禁止命令: ${cmd}`);
        return false;
      }
      logSim(`模拟执行命令: ${cmd}`);
      if (cmd.includes('/tpa')) {
        logSim(`  服务器返回: 已发送传送请求`);
      } else if (cmd.includes('/tpaccept')) {
        logSim(`  服务器返回: 已接受传送请求`);
      } else if (cmd.includes('/spawn') || cmd.includes('/home')) {
        simPosition = { x: 0, y: 64, z: 0 };
        logSim(`  已传送到出生点 (0,64,0)`);
      } else {
        logSim(`  服务器返回: 命令已执行`);
      }
      return true;
    }

    case 'move_to': {
      const tx = action.x || 0, ty = action.y || 64, tz = action.z || 0;
      const dx = tx - simPosition.x, dy = ty - simPosition.y, dz = tz - simPosition.z;
      const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
      logSim(`模拟移动: (${simPosition.x},${simPosition.y},${simPosition.z}) -> (${tx},${ty},${tz}) 距离${dist.toFixed(1)}格`);
      simPosition = { x: tx, y: ty, z: tz };
      await new Promise(r => setTimeout(r, Math.min(dist * 50, 2000)));
      logSim(`  到达目标位置`);
      return true;
    }

    case 'dig_block': {
      const name = action.block_name || 'stone';
      const count = Math.min(action.count || 1, DIG_MAX_COUNT);
      const maxDist = action.max_distance || DIG_DEFAULT_DISTANCE;
      const direction = action.direction || 'any';

      logSim(`模拟挖掘: ${name} x${count} 方向:${direction} 范围:${maxDist}格`);

      const picks = ['diamond_pickaxe','iron_pickaxe','stone_pickaxe','wooden_pickaxe'];
      const havePick = simInventory.find(i => picks.includes(i.name));
      if (havePick) logSim(`  已装备: ${havePick.name} (${havePick.durability})`);

      if (direction === 'down') {
        let dug = 0;
        for (let i = 0; i < count; i++) {
          if (recursionAbortFlag) { logSim(`  中断信号，已挖${dug}个`); break; }
          simPosition.y -= 1;
          dug++;
          if (i % 10 === 0) logSim(`  已挖${dug}个 ${name}，当前y=${simPosition.y}`);
          if (simPosition.y <= -10) {
            logSim(`  遇到 bedrock，停止挖掘 (y=${simPosition.y})`);
            break;
          }
        }
        logSim(`  挖掘完成: ${dug}个${name}，最终位置(${simPosition.x},${simPosition.y},${simPosition.z})`);
        return dug > 0;
      } else {
        logSim(`  搜索 ${maxDist}格范围内 ${name}...`);
        const found = Math.min(count, Math.floor(Math.random() * count) + 1);
        for (let i = 0; i < found; i++) {
          if (recursionAbortFlag) break;
          await new Promise(r => setTimeout(r, 100));
        }
        logSim(`  挖掘完成: ${found}个${name}`);
        return found > 0;
      }
    }

    case 'place_block': {
      const name = action.name || action.block_name || 'stone';
      const x = action.x ?? simPosition.x;
      const y = action.y ?? simPosition.y;
      const z = action.z ?? simPosition.z;
      logSim(`模拟放置: ${name} @(${x},${y},${z})`);
      return true;
    }

    case 'craft': {
      const item = action.item || action.recipe || 'unknown';
      const count = action.count || 1;
      logSim(`模拟合成: ${item} x${count}`);
      if (item === 'stick') {
        logSim(`  消耗: oak_planks x2 -> 产出: stick x${count * 4}`);
        simInventory.push({ name: 'stick', count: count * 4, slot: simInventory.length });
      } else if (item === 'crafting_table') {
        logSim(`  消耗: oak_planks x4 -> 产出: crafting_table x${count}`);
      } else {
        logSim(`  消耗材料 -> 产出: ${item} x${count}`);
      }
      return true;
    }

    case 'smelt': {
      const item = action.item || 'iron_ore';
      const count = action.count || 1;
      logSim(`模拟熔炼: ${item} x${count} -> ${item.replace('_ore','_ingot')} x${count}`);
      return true;
    }

    case 'drop_item': {
      const name = action.item_name || action.name || '';
      const count = action.count || 1;
      const found = simInventory.find(i => i.name === name);
      if (!found) {
        logWarn(`背包中无 ${name} (有: ${simInventory.map(i=>i.name).join(',')})`);
        return false;
      }
      const dropCount = Math.min(count, found.count);
      found.count -= dropCount;
      if (found.count <= 0) {
        const idx = simInventory.indexOf(found);
        simInventory.splice(idx, 1);
      }
      logSim(`模拟丢弃: ${dropCount}x ${name} (剩余: ${found.count})`);
      return true;
    }

    case 'equip': {
      const item = action.item || action.name || '';
      const hand = action.hand || 'hand';
      const found = simInventory.find(i => i.name === item);
      if (found) {
        logSim(`equip: ${found.name} -> ${hand} (${found.durability || 'N/A'})`);
        return true;
      }
      logWarn(`无 ${item} 可装备`);
      return false;
    }

    case 'select_hotbar': {
      const slot = Math.max(0, Math.min(8, action.slot || 0));
      simHotbar = slot;
      const item = simInventory.find(i => i.slot === slot);
      logSim(`热键栏 -> ${slot} ${item ? `(${item.name})` : '(空)'}`);
      return true;
    }

    case 'open_container': {
      const x = action.x ?? simPosition.x;
      const y = action.y ?? simPosition.y;
      const z = action.z ?? simPosition.z;
      logSim(`模拟打开容器 @(${x},${y},${z})`);
      logSim(`  容器内容: [1] iron_ingot x16  [2] coal x8  [3] bread x4`);
      return true;
    }

    case 'take_from_container': {
      const slot = action.slot || 0;
      const count = action.count || 1;
      logSim(`模拟取出: 容器[${slot}] x${count}`);
      return true;
    }

    case 'put_to_container': {
      const slot = action.slot || 0;
      const count = action.count || 1;
      logSim(`模拟放入: 容器[${slot}] x${count}`);
      return true;
    }

    case 'close_container': {
      logSim(`容器已关闭`);
      return true;
    }

    case 'scan_surroundings': {
      const r = action.radius || 5;
      logSim(`模拟扫描环境 (半径${r})`);
      logSim(`  位置: (${simPosition.x},${simPosition.y},${simPosition.z})`);
      logSim(`  【200米内可见玩家 ${VIRTUAL_PLAYERS.length} 人】(全部距离过远)`);
      for (const p of VIRTUAL_PLAYERS) {
        logSim(`    ${p.name} (距离${p.distance}米, 坐标未知)`);
      }
      logSim(`  【附近方块】`);
      logSim(`    stone x12, dirt x8, oak_log x3, cobblestone x5, coal_ore x2`);
      logSim(`  【附近工作方块】`);
      logSim(`    crafting_table @(${simPosition.x-1},${simPosition.y},${simPosition.z})`);
      return true;
    }

    case 'wait': {
      const ms = Math.min(action.ms || 500, WAIT_MAX_MS);
      logSim(`模拟等待: ${ms}ms`);
      await new Promise(r => setTimeout(r, Math.min(ms, 2000)));
      return true;
    }

    case 'stop': {
      recursionAbortFlag = true;
      taskQueue = [];
      taskActive = false;
      simControlStates = {};
      simSneaking = false;
      simJumping = false;
      logSim(`已停止所有动作`);
      return true;
    }

    case 'add_task': {
      const steps = action.steps || [];
      taskQueue.push(...steps);
      taskActive = true;
      logSim(`任务 +${steps.length} 步 (队列: ${taskQueue.length})`);
      return true;
    }

    default:
      logWarn(`未知动作: ${type}`);
      return false;
  }
}

// ── 真实动作执行 (正常模式调用) ──────────────────────
async function executeActionReal(action) {
  const type = action.type;
  logAct(`> 动作: ${type} ${JSON.stringify(action).slice(0,120)}`);

  switch (type) {

    case 'knowledge_add': {
      const key = action.key || 'AI录入';
      const value = action.value || action.content || '';
      if (!value) { logWarn('knowledge_add 缺少 value'); return false; }
      const id = addKnowledge(key, value);
      logAct(`知识库新增 ID:${id} 键:"${key}"`);
      return true;
    }

    case 'knowledge_query': {
      const keyword = action.keyword || action.key || '';
      if (!keyword) { logWarn('knowledge_query 缺少 keyword'); return false; }
      const results = queryKnowledge(keyword);
      logAct(`知识库查询 "${keyword}": ${results.length} 条匹配`);
      for (const r of results.slice(0, 5)) {
        logDebug(`  #${r.id}: ${r.value.slice(0, 80)}`);
      }
      return { type: 'knowledge_result', keyword, results };
    }

    case 'chat':
      if (action.message && bot) bot.chat(action.message.slice(0, 100));
      else if (action.message) logChat(`[${CFG.bot_username}] ${action.message}`);
      return true;

    case 'command': {
      const cmd = action.command || '';
      const banned = ['/swap','/hotbar','/pick','/hand','/offhand','/mainhand','/menu'];
      if (banned.some(b => cmd.startsWith(b))) { logWarn('禁止: ' + cmd); return false; }
      if (bot) bot.chat(cmd);
      else logAct(`[模拟] 命令: ${cmd}`);
      return true;
    }

    case 'move_to':
      try { await bot?.pathfinder?.goto(new Vec3(action.x||0, action.y||0, action.z||0)); }
      catch (e) { logDebug('move_to 失败: ' + e.message); }
      return true;

    case 'dig_block': {
      if (!bot) return false;
      const name = action.block_name || 'stone';
      const count = Math.min(action.count || 1, DIG_MAX_COUNT);
      const maxDist = action.max_distance || DIG_DEFAULT_DISTANCE;
      const direction = action.direction || 'any';
      const UNBREAKABLE = ['bedrock','barrier','end_portal_frame','end_portal','nether_portal','command_block'];

      const picks = ['diamond_pickaxe','iron_pickaxe','stone_pickaxe','wooden_pickaxe'];
      for (const p of picks) {
        const item = bot.inventory.items().find(i => i.name === p);
        if (item) { await bot.equip(item, 'hand'); break; }
      }

      let dug = 0;

      if (direction === 'down') {
        for (let i = 0; i < count; i++) {
          if (recursionAbortFlag) break;
          const pos = bot.entity.position.floored().offset(0, -1, 0);
          const block = bot.blockAt(pos);
          if (!block || block.name === 'air') { logDebug('脚下无方块'); break; }
          if (UNBREAKABLE.includes(block.name)) {
            logWarn(`不可破坏: ${block.name}，侧移`);
            let moved = false;
            for (const [dx, dz] of [[1,0],[0,1],[-1,0],[0,-1]]) {
              const nb = bot.blockAt(pos.offset(dx, 0, dz));
              if (nb && !UNBREAKABLE.includes(nb.name) && nb.name !== 'air') {
                try { await bot.dig(nb); dug++; moved = true; break; }
                catch {}
              }
            }
            if (!moved) break;
            continue;
          }
          try { await bot.dig(block); dug++; }
          catch (e) { logDebug('挖失败: ' + e.message); break; }
        }
      } else {
        const center = bot.entity.position.floored();
        let found = false;
        for (let r = 1; r <= maxDist && dug < count; r++) {
          for (let dx = -r; dx <= r && dug < count; dx++) {
            for (let dz = -r; dz <= r && dug < count; dz++) {
              if (recursionAbortFlag) break;
              const b = bot.blockAt(center.offset(dx, -1, dz));
              if (b && b.name === name && !UNBREAKABLE.includes(b.name)) {
                try { await bot.dig(b); dug++; found = true; }
                catch {}
              }
            }
          }
        }
        if (!found) logInfo(`附近无 ${name}`);
      }

      logOk(`挖了 ${dug} 个`);
      return dug > 0;
    }

    case 'drop_item': {
      if (!bot) return false;
      const name = action.item_name || '';
      const count = action.count || 1;
      const items = bot.inventory.items();
      const item = items.find(i => i.name === name) ||
             items.find(i => i.name.includes(name.replace('_','')));
      if (!item) { logWarn(`无 ${name} (有: ${items.map(i=>i.name).join(',')||'空'})`); return false; }
      await bot.toss(item, Math.min(count, item.count));
      logOk(`丢 ${Math.min(count, item.count)}x ${item.name}`);
      return true;
    }

    case 'select_hotbar':
      bot?.setQuickBarSlot(Math.max(0, Math.min(8, action.slot || 0)));
      return true;

    case 'equip': {
      if (!bot) return false;
      const item = bot.inventory.items().find(i => i.name === action.item);
      if (item) { await bot.equip(item, action.hand || 'hand'); return true; }
      return false;
    }

    case 'scan_surroundings': {
      if (!bot) return false;
      const r = action.radius || 5;
      const center = bot.entity.position.floored();
      const blocks = {};
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -r; dz <= r; dz++) {
            const b = bot.blockAt(center.offset(dx, dy, dz));
            if (b && b.name !== 'air') blocks[b.name] = (blocks[b.name] || 0) + 1;
          }
      logInfo(`扫描(${r}): ${Object.entries(blocks).slice(0,10).map(([k,v])=>k+'x'+v).join(', ')}`);
      return true;
    }

    case 'wait':
      await new Promise(r => setTimeout(r, Math.min(action.ms || 500, WAIT_MAX_MS)));
      return true;

    case 'stop':
      recursionAbortFlag = true;
      taskQueue = [];
      taskActive = false;
      bot?.clearControlStates();
      logOk('已停止');
      return true;

    case 'add_task':
      taskQueue.push(...(action.steps || []));
      taskActive = true;
      logInfo(`任务 +${(action.steps||[]).length} 步 (队列: ${taskQueue.length})`);
      return true;

    default:
      logWarn(`未知动作: ${type}`);
      return false;
  }
}

// ── 统一动作执行入口 ──────────────────────────────────
async function executeAction(action) {
  if (DEBUG_MODE) return executeActionSimulated(action);
  return executeActionReal(action);
}

// ── 执行动作列表 (含知识查询二次调AI) ───────────────
async function executeActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    consecutiveEmptyActions++;
    if (consecutiveEmptyActions >= 3) { logInfo('连续空动作，停止'); return; }
    return;
  }
  consecutiveEmptyActions = 0;

  const onlyChat = actions.every(a => a.type === 'chat');
  if (onlyChat) {
    logInfo('仅 chat，执行后停止递归');
    for (const a of actions) await executeAction(a);
    return;
  }

  // 检查是否有 knowledge_query 动作需要二次调AI
  const knowledgeResults = [];

  for (const action of actions) {
    if (recursionAbortFlag) { logInfo('中断信号，停止'); break; }
    const result = await executeAction(action);
    if (result && typeof result === 'object' && result.type === 'knowledge_result') {
      knowledgeResults.push(result);
    }
    await new Promise(r => setTimeout(r, 100));
  }

  // 如果有知识查询结果，构建新消息再次调AI
  if (knowledgeResults.length > 0 && !recursionAbortFlag) {
    const kbContext = knowledgeResults.map(kr => {
      if (kr.results.length === 0) return `知识库查询"${kr.keyword}": 无匹配`;
      return kr.results.map(r => `知识库查找结果：ID ${r.id}，内容：${r.value}`).join('\n');
    }).join('\n');

    logInfo('知识库有结果，再次调用AI...');

    const messages = [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'system', content: kbContext },
      { role: 'user', content: '基于以上知识库查询结果，继续你的任务。返回动作JSON数组，或[]表示完成。' }
    ];

    const result = await callModel(messages, { temperature: CFG.temperature });
    const newActions = parseActions(result);
    if (newActions.length > 0) {
      await executeActions(newActions);
    }
    return;
  }

  if (taskActive && taskQueue.length > 0) {
    const next = taskQueue.shift();
    if (next) {
      logInfo(`任务剩余 ${taskQueue.length}，执行下一步`);
      await executeAction(next);
      setTimeout(() => processNextTaskStep(), 500);
    }
  }
}

// ── 任务步骤推进 (每步调 AI) ────────────────────────
async function processNextTaskStep() {
  if (!taskActive || taskQueue.length === 0) { taskActive = false; return; }
  if (isProcessingMessage) return;

  isProcessingMessage = true;
  const ctx = chatHistory.slice(-6).map(m => `${m.author}: ${m.content}`).join('\n');
  const messages = [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: `任务队列还有 ${taskQueue.length} 步。上下文:\n${ctx}\n\n下一步动作JSON数组，或[]表示完成。` }
  ];

  const result = await callModel(messages, { temperature: 0.2 });
  const actions = parseActions(result);
  isProcessingMessage = false;

  if (actions.length > 0) await executeActions(actions);
  else { logOk('AI 判断任务完成'); taskActive = false; taskQueue = []; }
}

// ── 处理聊天消息 ──────────────────────────────────────
async function handleChatMessage(username, message, isPrivate) {
  const now = Date.now();
  const content = message.replace(/§[0-9a-fk-or]/gi, '').trim();
  if (!content) return;

  if (now - lastChatTime < CHAT_COOLDOWN_MS) return;
  lastChatTime = now;

  chatHistory.push({ author: username, content, time: now, private: isPrivate });
  if (chatHistory.length > MAX_CHAT_HISTORY) chatHistory.shift();

  if (!isPrivate && content.length > 2) queueForReview(content, username);

  const isWake = containsWake(content);
  const isAdmin = ADMINS.includes(username);

  if (!isWake && !isAdmin && !isPrivate) {
    logChat(`[${username}] ${content}`);
    return;
  }

  if (isProcessingMessage) {
    logDebug(`忽略(处理中): ${username}: ${content}`);
    return;
  }

  const command = isWake ? extractWake(content) : content;
  if (!command) { logDebug('空指令'); return; }

  logChat(`[${username}] -> ${command}`);
  isProcessingMessage = true;
  recursionAbortFlag = false;

  const ctx = chatHistory.slice(-8).map(m => `${m.author}: ${m.content}`).join('\n');
  const messages = [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: `玩家 ${username} 说: "${command}"\n最近聊天:\n${ctx}\n\n返回动作JSON数组:` }
  ];

  const result = await callModel(messages, { temperature: CFG.temperature });
  const actions = parseActions(result);
  isProcessingMessage = false;

  if (actions.length > 0) await executeActions(actions);
  else logDebug('AI 返回空');
}

// ── 终端手动命令 ────────────────────────────────────
function setupTerminal() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const P = DEBUG_MODE ? '\x1b[33m[DEBUG]\x1b[0m > ' : '\x1b[33m[终端]\x1b[0m > ';
  process.stdout.write(P);

  rl.on('line', async (line) => {
    const input = line.trim();
    if (!input) { process.stdout.write(P); return; }
    const parts = input.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const rest = parts.slice(1);
    const arg = rest.join(' ');

    switch (cmd) {
      case 'help':
        console.log('\x1b[33m--- FlayerBot 终端命令 ---\x1b[0m');
        console.log(' \x1b[36mhelp\x1b[0m                    显示帮助');
        console.log(' \x1b[36mchat <消息>\x1b[0m              以机器人身份发送聊天');
        console.log(' \x1b[36mmove <front|back|left|right> [格数]\x1b[0m');
        console.log(' \x1b[36mturn <left|right> [角度]\x1b[0m 转向');
        console.log(' \x1b[36mlook <up|down|straight>\x1b[0m  视角');
        console.log(' \x1b[36mhotbar <0-8>\x1b[0m             选择热键栏');
        console.log(' \x1b[36mjump\x1b[0m                    跳跃');
        console.log(' \x1b[36msneak [on|off]\x1b[0m           潜行');
        console.log(' \x1b[36mstatus\x1b[0m                   显示状态');
        console.log(' \x1b[36mstop\x1b[0m                    停止任务');
        console.log(' \x1b[36mclear\x1b[0m                   清屏');
        console.log(' \x1b[36mquit / exit\x1b[0m              退出');
        if (DEBUG_MODE) {
          console.log(' \x1b[36minject <玩家> <消息>\x1b[0m    模拟玩家发消息给AI');
          console.log(' \x1b[36mdebug_ai <消息>\x1b[0m         直接给AI发消息(绕过唤醒词)');
          console.log(' \x1b[36mknowledge\x1b[0m               查看知识库');
          console.log(' \x1b[36mposition\x1b[0m                查看当前坐标');
        }
        console.log('\x1b[90m 直接输入文字 -> 以管理员身份注入消息\x1b[0m');
        break;

      case 'chat':
        if (!arg) { logWarn('用法: chat <消息>'); break; }
        if (DEBUG_MODE) {
          logChat(`[${CFG.bot_username}] ${arg}`);
        } else {
          if (bot) bot.chat(arg);
          else { logWarn('未连接服务器'); break; }
          logOk(`已发送: ${arg}`);
        }
        break;

      case 'move': {
        const dir = rest[0];
        const dist = parseFloat(rest[1]) || 1;
        if (DEBUG_MODE) {
          let dx = 0, dz = 0;
          if (dir === 'front')  { dx = -Math.sin(simYaw)*dist; dz = -Math.cos(simYaw)*dist; }
          else if (dir === 'back')  { dx =  Math.sin(simYaw)*dist; dz =  Math.cos(simYaw)*dist; }
          else if (dir === 'left')  { dx = -Math.cos(simYaw)*dist; dz =  Math.sin(simYaw)*dist; }
          else if (dir === 'right') { dx =  Math.cos(simYaw)*dist; dz = -Math.sin(simYaw)*dist; }
          else { logWarn('用法: move <front|back|left|right> [格数]'); break; }
          const oldPos = {...simPosition};
          simPosition.x += Math.round(dx);
          simPosition.z += Math.round(dz);
          logSim(`移动${dir} ${dist}格: (${oldPos.x},${oldPos.y},${oldPos.z}) -> (${simPosition.x},${simPosition.y},${simPosition.z})`);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          const yaw = bot.entity.yaw;
          let dx = 0, dz = 0;
          if (dir === 'front') { dx = -Math.sin(yaw)*dist; dz = -Math.cos(yaw)*dist; }
          else if (dir === 'back') { dx = Math.sin(yaw)*dist; dz = Math.cos(yaw)*dist; }
          else if (dir === 'left') { dx = -Math.cos(yaw)*dist; dz = Math.sin(yaw)*dist; }
          else if (dir === 'right') { dx = Math.cos(yaw)*dist; dz = -Math.sin(yaw)*dist; }
          else { logWarn('用法: move <front|back|left|right> [格数]'); break; }
          const target = bot.entity.position.offset(dx, 0, dz);
          bot.lookAt(target.offset(0, bot.entity.position.y, 0), true);
          bot.setControlState('forward', true);
          setTimeout(() => bot.setControlState('forward', false), dist * 400);
          logOk(`向${dir}移动${dist}格`);
        }
        break;
      }

      case 'turn': {
        if (DEBUG_MODE) {
          const tdir = rest[0];
          const deg = parseFloat(rest[1]) || 90;
          const rad = deg * Math.PI / 180;
          if (tdir === 'left') simYaw += rad;
          else if (tdir === 'right') simYaw -= rad;
          else { logWarn('用法: turn <left|right> [角度]'); break; }
          while (simYaw > Math.PI) simYaw -= 2*Math.PI;
          while (simYaw < -Math.PI) simYaw += 2*Math.PI;
          logSim(`转向${tdir} ${deg}° (yaw=${simYaw.toFixed(2)})`);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          const tdir = rest[0];
          const deg = parseFloat(rest[1]) || 90;
          const rad = deg * Math.PI / 180;
          const cur = bot.entity.yaw;
          bot.look(tdir === 'left' ? cur + rad : cur - rad, bot.entity.pitch, true);
          logOk(`转向${tdir} ${deg}°`);
        }
        break;
      }

      case 'look': {
        if (DEBUG_MODE) {
          const v = rest[0];
          if (v === 'up')        simPitch = -Math.PI/2*0.9;
          else if (v === 'down')  simPitch =  Math.PI/2*0.9;
          else if (v === 'straight') simPitch = 0;
          else { logWarn('用法: look <up|down|straight>'); break; }
          logSim(`视角: ${v} (pitch=${simPitch.toFixed(2)})`);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          const v = rest[0];
          if (v === 'up')    bot.look(bot.entity.yaw, -Math.PI/2*0.9, true);
          else if (v === 'down') bot.look(bot.entity.yaw, Math.PI/2*0.9, true);
          else if (v === 'straight') bot.look(bot.entity.yaw, 0, true);
          else { logWarn('用法: look <up|down|straight>'); break; }
          logOk(`视角: ${v}`);
        }
        break;
      }

      case 'hotbar': {
        const slot = parseInt(rest[0]);
        if (isNaN(slot) || slot < 0 || slot > 8) { logWarn('用法: hotbar <0-8>'); break; }
        if (DEBUG_MODE) {
          simHotbar = slot;
          const item = simInventory.find(i => i.slot === slot);
          logSim(`热键栏 -> ${slot} ${item ? `(${item.name})` : '(空)'}`);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          bot.setQuickBarSlot(slot);
          logOk(`热键栏 -> ${slot}`);
        }
        break;
      }

      case 'jump':
        if (DEBUG_MODE) {
          simJumping = true;
          logSim(`跳跃! (y: ${simPosition.y} -> ${simPosition.y+1})`);
          simPosition.y += 1;
          setTimeout(() => { simJumping = false; simPosition.y -= 1; }, 500);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          bot.setControlState('jump', true);
          setTimeout(() => bot.setControlState('jump', false), 200);
          logOk('跳跃');
        }
        break;

      case 'sneak': {
        const on = rest[0] !== 'off';
        if (DEBUG_MODE) {
          simSneaking = on;
          logSim(`潜行 ${on ? 'ON' : 'OFF'}`);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          bot.setControlState('sneak', on);
          logOk(on ? '潜行 ON' : '潜行 OFF');
        }
        break;
      }

      case 'status': {
        if (DEBUG_MODE) {
          console.log(`\x1b[36m  -- 模拟状态 --\x1b[0m`);
          console.log(`  位置: (${simPosition.x}, ${simPosition.y}, ${simPosition.z})`);
          console.log(`  视角: yaw=${simYaw.toFixed(2)} pitch=${simPitch.toFixed(2)}`);
          console.log(`  生命: ${simHealth}/20  饥饿: ${simFood}/20`);
          console.log(`  热键: ${simHotbar}  潜行: ${simSneaking}  跳跃: ${simJumping}`);
          console.log(`  背包(${simInventory.length}): ${simInventory.map(i=>`${i.name}x${i.count}`).join(', ')}`);
          console.log(`  处理中: ${isProcessingMessage}  队列: ${taskQueue.length}  知识库: ${Object.keys(knowledgeBase).length}条`);
        } else {
          if (!bot) { logWarn('未连接服务器'); break; }
          const p = bot.entity.position;
          console.log(`  位置: (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`);
          console.log(`  生命: ${bot.health?.toFixed(0)}/${bot.maxHealth}`);
          console.log(`  饥饿: ${bot.food}/${bot.maxFood}`);
          console.log(`  在线: ${Object.keys(bot.players).length} 人`);
          console.log(`  背包: ${bot.inventory.items().length} 个物品`);
          console.log(`  处理中: ${isProcessingMessage}  队列: ${taskQueue.length}`);
          console.log(`  知识库: ${Object.keys(knowledgeBase).length}条`);
        }
        break;
      }

      case 'position':
        if (DEBUG_MODE) console.log(`(${simPosition.x}, ${simPosition.y}, ${simPosition.z})`);
        else if (bot) console.log(`(${bot.entity.position.x.toFixed(1)}, ${bot.entity.position.y.toFixed(1)}, ${bot.entity.position.z.toFixed(1)})`);
        break;

      case 'knowledge': {
        const entries = Object.entries(knowledgeBase);
        if (entries.length === 0) { console.log('  (知识库为空)'); break; }
        console.log(`\x1b[36m  -- 知识库 (${entries.length}条) --\x1b[0m`);
        for (const [k, v] of entries.slice(-20)) {
          console.log(`  #${k}: ${v.slice(0, 100)}`);
        }
        break;
      }

      case 'inject':
      case 'simulate': {
        if (!DEBUG_MODE) { logWarn('inject 仅 debug 模式可用'); break; }
        const player = rest[0];
        const msg = rest.slice(1).join(' ');
        if (!player || !msg) { logWarn('用法: inject <玩家名> <消息>'); break; }
        logChat(`[模拟] ${player}: ${msg}`);
        handleChatMessage(player, msg, false);
        break;
      }

      case 'debug_ai': {
        if (!DEBUG_MODE) { logWarn('debug_ai 仅 debug 模式可用'); break; }
        if (!arg) { logWarn('用法: debug_ai <直接发给AI的消息>'); break; }
        logChat(`[DEBUG->AI] ${arg}`);
        handleChatMessage('[DEBUG]', arg, false);
        break;
      }

      case 'stop':
        recursionAbortFlag = true;
        isProcessingMessage = false;
        taskQueue = [];
        taskActive = false;
        if (DEBUG_MODE) {
          simControlStates = {};
          simSneaking = false;
          simJumping = false;
          logSim(`已停止所有动作`);
        } else {
          if (bot) bot.clearControlStates();
          logOk('已停止所有动作');
        }
        break;

      case 'clear':
        console.clear();
        break;

      case 'quit':
      case 'exit':
        logInfo('关闭中...');
        if (reviewTimer) clearTimeout(reviewTimer);
        if (!DEBUG_MODE && reviewQueue.length > 0) {
          logInfo(`剩余 ${reviewQueue.length} 条待审查，可手动运行: python knowmgr.py --review`);
        }
        if (bot) bot.quit();
        try { logStream.end(); } catch {}
        process.exit(0);
        break;

      default:
        if (DEBUG_MODE) {
          logChat(`[终端->AI] ${input}`);
          handleChatMessage('[终端]管理员', input, false);
        } else {
          if (bot) handleChatMessage('[终端]管理员', input, false);
          else logWarn('机器人未连接');
        }
    }
    process.stdout.write(P);
  });

  rl.on('close', () => process.exit(0));
}

// ── 启动 Bot (正常模式) ──────────────────────────────
function startBot() {
  logInfo(`连接 ${CFG.server_host}:${CFG.server_port} 用户: ${CFG.bot_username}`);

  const botOpts = {
    host: CFG.server_host,
    port: CFG.server_port,
    username: CFG.bot_username,
    version: '1.21.4'
  };
  if (CFG.server_password) botOpts.password = CFG.server_password;

  bot = mineflayer.createBot(botOpts);

  bot.on('login', () => logOk(`已登录: ${bot.username}`));
  bot.on('spawn', () => logOk(`已生成: ${bot.entity.position}`));

  bot.on('chat', (username, message) => {
    if (username === bot.username) return;
    const isPrivate = message.startsWith('/msg ') || message.startsWith('/tell ') || message.startsWith('/w ');
    handleChatMessage(username, message, isPrivate);
  });

  bot.on('error', (e) => logErr('Bot错误: ' + e.message));
  bot.on('end', (reason) => { logWarn('断开: ' + reason); bot = null; });
  bot.on('kicked', (reason) => logWarn('被踢: ' + reason));
}

// ── 优雅退出 ──────────────────────────────────────────
process.on('SIGINT', () => {
  logInfo('收到 SIGINT，关闭中...');
  if (reviewTimer) clearTimeout(reviewTimer);
  if (reviewQueue.length > 0) {
    if (DEBUG_MODE) logInfo(`剩余 ${reviewQueue.length} 条待审查`);
    else logInfo(`剩余 ${reviewQueue.length} 条待审查，可手动运行: python knowmgr.py --review`);
  }
  if (bot) bot.quit();
  try { logStream.end(); } catch {}
  process.exit(0);
});

// ── 启动 ──────────────────────────────────────────────
if (DEBUG_MODE) {
  console.log('\x1b[36m---- FlayerBot DEBUG v3.0 ----\x1b[0m');
  logInfo(`管理员: ${ADMINS.join(', ')}`);
  logInfo(`知识库: ${Object.keys(knowledgeBase).length} 条`);
  logInfo(`配置: ${CONFIG_FILE}`);
  logInfo(`模拟坐标: (${simPosition.x},${simPosition.y},${simPosition.z})`);
  logInfo(`虚拟玩家: ${VIRTUAL_PLAYERS.map(p=>p.name).join(', ')}`);
  logInfo(`提示: 输入 "inject <玩家> <消息>" 模拟玩家唤醒AI`);
  logInfo(`提示: 输入 "debug_ai <消息>" 直接向AI发消息`);
} else {
  console.log('\x1b[36m---- FlayerBot v3.0 ----\x1b[0m');
  logInfo(`管理员: ${ADMINS.join(', ')}`);
  logInfo(`知识库: ${Object.keys(knowledgeBase).length} 条`);
  logInfo(`配置: ${CONFIG_FILE}`);
}

setupTerminal();
if (DEBUG_MODE) {
  // debug 模式: 不连接服务器，等待终端命令
} else {
  startBot();
}
