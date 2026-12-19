#!/usr/bin/env node

/**
 * BTI MCP stdio proxy - для Desktop Claude
 * Проксирует stdio → HTTP JSON-RPC → BTI_API
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const readline = require('readline');

// Отладочные сообщения идут в stderr (видны в логах Desktop Claude)
const log = (msg) => process.stderr.write(`[BTI-MCP] ${msg}\n`);

// Admin tools живут на отдельном /mcp/admin endpoint (см. #1606), все остальные — на /mcp/streamable.
const ADMIN_TOOL_NAMES = new Set(['query_database', 'execute_python']);
const PATH_STREAMABLE = '/mcp/streamable';
const PATH_ADMIN = '/mcp/admin';

log('Starting BTI MCP stdio proxy...');

// Идентификация агента для per-agent гейта (#2176). Desktop-режимы (Chat/Code/Cowork)
// неразличимы по UA -> код агента объявляется ЯВНО через env BTI_MCP_AGENT.
// #2280: молчаливый дефолт 'CCL' убран — fail-loud. Иначе чужой режим (Desktop Chat)
// молча уходил под CCL. Единственный потребитель моста — Desktop Chat (=DC, env задан).
const AGENT_CODE = process.env.BTI_MCP_AGENT;
if (!AGENT_CODE) {
  process.stderr.write('[BTI-MCP] FATAL: BTI_MCP_AGENT не задан — мост обязан идентифицировать агента явно (#2280, дефолт убран). Задайте env BTI_MCP_AGENT (напр. DC для Desktop Chat).\n');
  process.exit(1);
}
// #3623: машина моста (s_host) — env BTI_MCP_HOST уходит заголовком X-Agent-Host; нет переменной — заголовка нет, как раньше.
const sAgentHost = (process.env.BTI_MCP_HOST || '').trim();

// 11.10: без токена мост держался только на допуске по User-Agent; при AllowUserAgentBypass=false
// сервер отвечает 401 и bti-local не стартует. Токен — форма БЗ a17ed3e0.
// #3084: адрес и токен — из машинного файла C:\Data\aion_mcp.json {"url": "...", "token": "..."} (общий с wv2AI),
// env BTI_MCP_URL / BTI_MCP_TOKEN перекрывают файл. Нет ни того ни другого — https://btiapi.net без токена (#3826).
const SETTINGS_FILE = 'C:\\Data\\aion_mcp.json';
let eSettings = {};
try {
  if (fs.existsSync(SETTINGS_FILE)) eSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8').replace(/^\uFEFF/, ''));
} catch (e) {
  log(`WARN: ${SETTINGS_FILE} не прочитан: ${e.message}`);
}
const BASE_URL = new URL(process.env.BTI_MCP_URL || eSettings.url || 'https://btiapi.net');
// #3465: токен агента — env BTI_MCP_TOKEN (DC: в claude_desktop_config.json), иначе tokens[<агент>] файла, иначе прежний общий token
const BEARER_TOKEN = process.env.BTI_MCP_TOKEN || (eSettings.tokens || {})[process.env.BTI_MCP_AGENT] || eSettings.token;
log(`Server ${BASE_URL.origin}, token: ${BEARER_TOKEN ? 'yes' : 'no'}, agent: ${AGENT_CODE}, host: ${sAgentHost || '-'}`);
if (!BEARER_TOKEN) log('WARN: токен не задан — /mcp/admin закрыт, /mcp/streamable только по User-Agent (AllowUserAgentBypass)');

// Читаем JSON-RPC из stdin построчно
const rl = readline.createInterface({
  input: process.stdin,
  terminal: false
});

rl.on('line', async (line) => {
  try {
    const request = JSON.parse(line);
    const isNotification = request.id === undefined || request.id === null;
    log(`Request: ${request.method} (id=${request.id}, notification=${isNotification})`);

    // Для notifications: отправляем на сервер но НЕ ждём ответа
    if (isNotification) {
      makeHttpRequest(PATH_STREAMABLE, request).catch(err => log(`Notification error: ${err.message}`));
      // Notifications не требуют ответа согласно JSON-RPC 2.0
      log(`Notification sent, no response expected`);
      return;
    }

    // tools/list: объединяем результаты /mcp/streamable + /mcp/admin
    if (request.method === 'tools/list') {
      const response = await mergeToolsList(request);
      process.stdout.write(JSON.stringify(response) + '\n');
      log(`Response sent for id=${request.id} (merged tools/list)`);
      return;
    }

    // tools/call: маршрутизация по имени tool
    if (request.method === 'tools/call') {
      const sToolName = request.params && request.params.name;
      const sPath = ADMIN_TOOL_NAMES.has(sToolName) ? PATH_ADMIN : PATH_STREAMABLE;
      const response = await makeHttpRequest(sPath, request);
      process.stdout.write(JSON.stringify(response) + '\n');
      log(`Response sent for id=${request.id} (tool=${sToolName} via ${sPath})`);
      return;
    }

    // Все остальные методы (initialize / resources/list / prompts/list / ...) → /mcp/streamable
    const response = await makeHttpRequest(PATH_STREAMABLE, request);

    // Отвечаем в stdout
    process.stdout.write(JSON.stringify(response) + '\n');
    log(`Response sent for id=${request.id}`);
  } catch (error) {
    log(`ERROR: ${error.message}`);
    // Сохраняем id из запроса, если он был
    let requestId = 'error-0';
    try {
      const parsed = JSON.parse(line);
      if (parsed.id !== undefined && parsed.id !== null) {
        requestId = parsed.id;
      }
    } catch (e) { /* ignore */ }
    
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: requestId,  // Zod требует string|number, не null!
      error: {
        code: -32603,
        message: error.message
      }
    }) + '\n');
  }
});

async function makeHttpRequest(sPath, rpcRequest) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(rpcRequest);

    const options = {
      hostname: BASE_URL.hostname,
      port: BASE_URL.port || (BASE_URL.protocol === 'https:' ? 443 : 80),
      path: sPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'User-Agent': process.env.BTI_MCP_UA || 'claude-desktop-stdio-bridge',
        // Идентификация агента для per-agent гейта (as_allowed_agents, #2176). Код агента
        // задан ЯВНО через env BTI_MCP_AGENT и провалидирован на старте (#2280, fail-loud).
        'X-Agent-Code': AGENT_CODE
      },
      timeout: 20000  // 20 сек
    };
    if (BEARER_TOKEN) options.headers['Authorization'] = `Bearer ${BEARER_TOKEN}`;
    if (sAgentHost) options.headers['X-Agent-Host'] = sAgentHost;

    const req = (BASE_URL.protocol === 'https:' ? https : http).request(options, (res) => {
      let data = '';
      res.setEncoding('utf8');  // #5412: буква на стыке кусков ответа не портится
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let eBody;
        try {
          eBody = JSON.parse(data);
        } catch (e) {
          reject(new Error(`HTTP ${res.statusCode}, invalid JSON: ${data}`));
          return;
        }
        // Ответ не по JSON-RPC (401 {"error":"..."}) без id клиент не сопоставит с запросом и ждёт
        // до тайм-аута — отдаём ошибку, её обработчик line вернёт JSON-RPC error с id запроса.
        if (!eBody || eBody.jsonrpc !== '2.0') {
          reject(new Error(`HTTP ${res.statusCode} ${sPath}: ${data}`));
          return;
        }
        resolve(eBody);
      });
    });

    req.on('error', (e) => reject(e));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });

    req.write(postData);
    req.end();
  });
}

// Объединяет tools из /mcp/streamable и /mcp/admin в один tools/list ответ.
// Если один из endpoint падает — возвращаем результат другого (graceful degradation).
async function mergeToolsList(request) {
  const lPaths = [PATH_STREAMABLE, PATH_ADMIN];
  const lResults = await Promise.allSettled(lPaths.map(s => makeHttpRequest(s, request)));

  const lTools = [];
  let eBaseResponse = null;
  for (let i = 0; i < lResults.length; i++) {
    const eItem = lResults[i];
    if (eItem.status === 'fulfilled') {
      const eResponse = eItem.value;
      if (!eBaseResponse) eBaseResponse = eResponse;
      const lEndpointTools = (eResponse && eResponse.result && Array.isArray(eResponse.result.tools))
        ? eResponse.result.tools : [];
      lTools.push(...lEndpointTools);
      log(`tools/list ${lPaths[i]}: ${lEndpointTools.length} tools`);
    } else {
      log(`tools/list ${lPaths[i]} FAILED: ${eItem.reason && eItem.reason.message}`);
    }
  }

  if (!eBaseResponse) {
    throw new Error('Both /mcp/streamable and /mcp/admin failed for tools/list');
  }

  return {
    jsonrpc: '2.0',
    id: request.id,
    result: { tools: lTools }
  };
}

process.on('uncaughtException', (error) => {
  log(`FATAL: ${error.message}`);
  process.exit(1);
});

log('BTI MCP proxy ready');
