import fs from 'node:fs';
import path from 'node:path';

export interface WorkspaceToolResult {
  ok: boolean;
  tool: string;
  path?: string;
  summary: string;
  output: string;
  mutated?: boolean;
}

export interface WorkspaceToolCallSpec {
  tool: string;
  args: Record<string, unknown>;
}

export const WORKSPACE_TOOL_NAMES = new Set([
  'list_files',
  'read_file',
  'write_file',
  'patch_file',
  'delete_file',
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_READ_LINES = 500;
const MAX_READ_BYTES = 32 * 1024; // 32 KB
const MAX_LIST_ENTRIES = 200;
const IGNORED_LIST_DIRS = new Set(['.git', 'node_modules']);

export const OPENAI_WORKSPACE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories inside the authorized project workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative path inside workspace (defaults to ".").',
          },
          maxDepth: {
            type: 'number',
            description: 'Maximum directory depth to traverse (1-8, defaults to 4).',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 text file inside the authorized project workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside workspace.' },
          startLine: { type: 'number', description: 'Optional 1-indexed start line.' },
          endLine: { type: 'number', description: 'Optional 1-indexed inclusive end line.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'patch_file',
      description: 'Replace exact text inside an existing UTF-8 text file in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside workspace.' },
          oldText: { type: 'string', description: 'Exact text to replace.' },
          newText: { type: 'string', description: 'Replacement text.' },
          replaceAll: {
            type: 'boolean',
            description: 'Replace all occurrences instead of requiring a single unique match.',
          },
        },
        required: ['path', 'oldText', 'newText'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a UTF-8 text file inside the authorized project workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside workspace.' },
          content: { type: 'string', description: 'Full UTF-8 text content to write.' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Delete a single existing file inside the authorized project workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside workspace.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
];

function isSubPathOrEqual(rootReal: string, candidateReal: string): boolean {
  const rel = path.relative(rootReal, candidateReal);
  if (!rel) return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

function toPosixRel(rootReal: string, target: string): string {
  const rel = path.relative(rootReal, target);
  if (!rel) return '.';
  return rel.split(path.sep).join('/');
}

function touchesGitDir(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean);
  return segments.some((seg) => seg.toLowerCase() === '.git');
}

function ensureNoSymlinkEscape(rootReal: string, target: string): void {
  const rel = path.relative(rootReal, target);
  if (!rel) return;
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = rootReal;
  for (const part of parts) {
    cur = path.join(cur, part);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(cur);
    } catch {
      break;
    }
    if (stat.isSymbolicLink()) {
      const real = fs.realpathSync(cur);
      if (!isSubPathOrEqual(rootReal, real)) {
        throw new Error(`路径符号链接越界，已拒绝访问: ${part}`);
      }
      cur = real;
    }
  }
}

export function resolveSafeWorkspacePath(
  workspaceDir: string,
  rawPath: string,
  opts: { allowRoot?: boolean } = {}
): { rootReal: string; target: string; relPosix: string } {
  if (!workspaceDir || !workspaceDir.trim()) {
    throw new Error('未指定工作目录，无法执行文件操作');
  }
  const rootReal = fs.realpathSync(path.resolve(workspaceDir));
  const input = String(rawPath ?? '');
  if (input.includes('\0')) {
    throw new Error('路径包含非法空字节，已拒绝访问');
  }

  let normalized = input.trim();
  if (!normalized) {
    if (opts.allowRoot) {
      return { rootReal, target: rootReal, relPosix: '.' };
    }
    throw new Error('文件路径不能为空');
  }

  // Handle paths that might accidentally include the workspace prefix
  const candidate = path.isAbsolute(normalized)
    ? path.resolve(normalized)
    : path.resolve(rootReal, normalized);

  if (!isSubPathOrEqual(rootReal, candidate)) {
    throw new Error(`路径超出授权工作目录范围，已拒绝访问: ${normalized}`);
  }

  const relFromRoot = path.relative(rootReal, candidate);
  if (relFromRoot && touchesGitDir(relFromRoot)) {
    throw new Error('出于安全限制，禁止读写或删除 .git 目录内的文件');
  }
  if (!relFromRoot && !opts.allowRoot) {
    throw new Error('不能将工作目录根路径作为单个文件目标');
  }

  // Check symlinks along existing segments
  ensureNoSymlinkEscape(rootReal, candidate);

  // Canonicalize existing target or nearest existing ancestor
  if (fs.existsSync(candidate)) {
    const targetReal = fs.realpathSync(candidate);
    if (!isSubPathOrEqual(rootReal, targetReal)) {
      throw new Error(`目标真实路径超出授权工作目录范围，已拒绝访问: ${normalized}`);
    }
    const finalRel = path.relative(rootReal, targetReal);
    if (finalRel && touchesGitDir(finalRel)) {
      throw new Error('出于安全限制，禁止读写或删除 .git 目录内的文件');
    }
    return { rootReal, target: targetReal, relPosix: toPosixRel(rootReal, targetReal) };
  }

  let ancestor = path.dirname(candidate);
  while (ancestor && !fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  if (!ancestor || !fs.existsSync(ancestor)) {
    throw new Error(`找不到有效的父目录: ${normalized}`);
  }
  const ancestorReal = fs.realpathSync(ancestor);
  if (!isSubPathOrEqual(rootReal, ancestorReal)) {
    throw new Error(`父目录超出授权工作目录范围，已拒绝访问: ${normalized}`);
  }
  return { rootReal, target: candidate, relPosix: toPosixRel(rootReal, candidate) };
}

function isLikelyBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  if (sampleLen === 0) return false;
  let nulCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) nulCount++;
  }
  return nulCount / sampleLen > 0.01;
}

export function executeWorkspaceTool(
  workspaceDir: string,
  toolName: string,
  rawArgs: Record<string, unknown> = {}
): WorkspaceToolResult {
  const tool = String(toolName || '').trim();
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  try {
    if (!WORKSPACE_TOOL_NAMES.has(tool)) {
      return {
        ok: false,
        tool,
        summary: `不支持的工作区工具: ${tool}`,
        output: `Unknown tool "${tool}". Supported tools: list_files, read_file, patch_file, write_file, delete_file.`,
      };
    }

    if (tool === 'list_files') {
      const rel = typeof args.path === 'string' && args.path.trim() ? args.path : '.';
      const rawDepth = Number(args.maxDepth);
      const maxDepth = Number.isFinite(rawDepth) ? Math.max(1, Math.min(8, Math.floor(rawDepth))) : 4;
      const { rootReal, target, relPosix } = resolveSafeWorkspacePath(workspaceDir, rel, {
        allowRoot: true,
      });
      if (!fs.existsSync(target)) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `目录不存在: ${relPosix}`,
          output: `Directory not found: ${relPosix}`,
        };
      }
      const stat = fs.statSync(target);
      if (!stat.isDirectory()) {
        return {
          ok: true,
          tool,
          path: relPosix,
          summary: `文件: ${relPosix} (${stat.size} bytes)`,
          output: `[file] ${relPosix} (${stat.size} bytes)`,
        };
      }
      const entries: string[] = [];
      let truncated = false;
      const walk = (dir: string, depth: number): void => {
        if (depth > maxDepth || entries.length >= MAX_LIST_ENTRIES) {
          if (entries.length >= MAX_LIST_ENTRIES) truncated = true;
          return;
        }
        let items: fs.Dirent[];
        try {
          items = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        items.sort((a, b) => a.name.localeCompare(b.name));
        for (const item of items) {
          if (entries.length >= MAX_LIST_ENTRIES) {
            truncated = true;
            return;
          }
          if (item.isDirectory() && IGNORED_LIST_DIRS.has(item.name.toLowerCase())) continue;
          const full = path.join(dir, item.name);
          const itemRel = toPosixRel(rootReal, full);
          if (item.isDirectory()) {
            entries.push(`[dir] ${itemRel}/`);
            walk(full, depth + 1);
          } else if (item.isFile()) {
            let size = 0;
            try {
              size = fs.statSync(full).size;
            } catch {
              size = 0;
            }
            entries.push(`[file] ${itemRel} (${size} bytes)`);
          }
        }
      };
      walk(target, 1);
      const output =
        entries.length === 0
          ? '（目录为空）'
          : entries.join('\n') + (truncated ? `\n...（已截断，仅展示前 ${MAX_LIST_ENTRIES} 项）` : '');
      return {
        ok: true,
        tool,
        path: relPosix,
        summary: `列出 ${relPosix} 共 ${entries.length} 项${truncated ? '（已截断）' : ''}`,
        output,
      };
    }

    if (tool === 'read_file') {
      const { target, relPosix } = resolveSafeWorkspacePath(workspaceDir, String(args.path ?? ''));
      if (!fs.existsSync(target)) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `文件不存在: ${relPosix}`,
          output: `File not found: ${relPosix}`,
        };
      }
      const stat = fs.statSync(target);
      if (!stat.isFile()) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `目标不是普通文件: ${relPosix}`,
          output: `Path is not a file: ${relPosix}`,
        };
      }
      if (stat.size > MAX_FILE_BYTES) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `文件过大（>${MAX_FILE_BYTES} bytes）: ${relPosix}`,
          output: `File exceeds ${MAX_FILE_BYTES} bytes limit (${stat.size} bytes): ${relPosix}`,
        };
      }
      const buf = fs.readFileSync(target);
      if (isLikelyBinary(buf)) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `二进制文件不支持文本读取: ${relPosix}`,
          output: `Binary file cannot be read as UTF-8 text: ${relPosix}`,
        };
      }
      const text = buf.toString('utf8');
      const allLines = text.split(/\r?\n/);
      const rawStart = Number(args.startLine);
      const rawEnd = Number(args.endLine);
      const startLine = Number.isFinite(rawStart) ? Math.max(1, Math.floor(rawStart)) : 1;
      const requestedEnd = Number.isFinite(rawEnd) ? Math.max(startLine, Math.floor(rawEnd)) : allLines.length;
      const endLine = Math.min(allLines.length, requestedEnd, startLine + MAX_READ_LINES - 1);

      const linesOut: string[] = [];
      let bytes = 0;
      let truncated = endLine < Math.min(allLines.length, requestedEnd);
      for (let ln = startLine; ln <= endLine; ln++) {
        const lineStr = `${ln}: ${allLines[ln - 1]}`;
        const lineBytes = Buffer.byteLength(lineStr, 'utf8') + 1;
        if (bytes + lineBytes > MAX_READ_BYTES && linesOut.length > 0) {
          truncated = true;
          break;
        }
        linesOut.push(lineStr);
        bytes += lineBytes;
      }
      const header = `File: ${relPosix} (lines ${startLine}-${startLine + Math.max(0, linesOut.length - 1)} of ${allLines.length})`;
      const suffix = truncated ? '\n...（内容已截断，请传 startLine / endLine 分段读取）' : '';
      return {
        ok: true,
        tool,
        path: relPosix,
        summary: `读取 ${relPosix}（${linesOut.length}/${allLines.length} 行）`,
        output: `${header}\n${linesOut.join('\n')}${suffix}`,
      };
    }

    if (tool === 'write_file') {
      const content = typeof args.content === 'string' ? args.content : String(args.content ?? '');
      const contentBytes = Buffer.byteLength(content, 'utf8');
      if (contentBytes > MAX_FILE_BYTES) {
        return {
          ok: false,
          tool,
          path: String(args.path ?? ''),
          summary: `写入内容超过 2MB 限制`,
          output: `Content exceeds ${MAX_FILE_BYTES} bytes limit (${contentBytes} bytes).`,
        };
      }
      const { rootReal, target, relPosix } = resolveSafeWorkspacePath(
        workspaceDir,
        String(args.path ?? '')
      );
      if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `目标是目录，无法覆盖写入: ${relPosix}`,
          output: `Cannot write to directory: ${relPosix}`,
        };
      }
      const parentDir = path.dirname(target);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
        const parentReal = fs.realpathSync(parentDir);
        if (!isSubPathOrEqual(rootReal, parentReal)) {
          throw new Error(`创建的父目录越界: ${relPosix}`);
        }
      }
      const existed = fs.existsSync(target);
      fs.writeFileSync(target, content, 'utf8');
      return {
        ok: true,
        tool,
        path: relPosix,
        mutated: true,
        summary: `${existed ? '覆盖写入' : '新建文件'} ${relPosix} (${contentBytes} bytes)`,
        output: `Successfully ${existed ? 'overwrote' : 'created'} ${relPosix} (${contentBytes} bytes).`,
      };
    }

    if (tool === 'patch_file') {
      const oldText = typeof args.oldText === 'string' ? args.oldText : '';
      const newText = typeof args.newText === 'string' ? args.newText : '';
      const replaceAll = Boolean(args.replaceAll);
      const { target, relPosix } = resolveSafeWorkspacePath(workspaceDir, String(args.path ?? ''));
      if (!oldText) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `patch_file 的 oldText 不能为空`,
          output: 'oldText must be a non-empty string.',
        };
      }
      if (!fs.existsSync(target)) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `文件不存在: ${relPosix}`,
          output: `File not found: ${relPosix}`,
        };
      }
      const stat = fs.statSync(target);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `目标不可修补（非普通文件或超过 2MB）: ${relPosix}`,
          output: `Target is not a patchable text file: ${relPosix}`,
        };
      }
      const original = fs.readFileSync(target, 'utf8');
      const parts = original.split(oldText);
      const occurrences = parts.length - 1;
      if (occurrences === 0) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `未在 ${relPosix} 中找到匹配的 oldText`,
          output: `oldText was not found in ${relPosix}. Read the file first and copy the exact text.`,
        };
      }
      if (occurrences > 1 && !replaceAll) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `oldText 在 ${relPosix} 中匹配了 ${occurrences} 处，请提供更多上下文或设 replaceAll=true`,
          output: `oldText matched ${occurrences} times in ${relPosix}. Provide more context or set replaceAll=true.`,
        };
      }
      const updated = replaceAll
        ? parts.join(newText)
        : original.replace(oldText, () => newText);
      fs.writeFileSync(target, updated, 'utf8');
      const delta = Buffer.byteLength(updated, 'utf8') - Buffer.byteLength(original, 'utf8');
      const replacedCount = replaceAll ? occurrences : 1;
      return {
        ok: true,
        tool,
        path: relPosix,
        mutated: true,
        summary: `修补 ${relPosix}（替换 ${replacedCount} 处，字节变化 ${delta >= 0 ? '+' : ''}${delta}）`,
        output: `Patched ${relPosix}: replaced ${replacedCount} occurrence(s), byte delta ${delta >= 0 ? '+' : ''}${delta}.`,
      };
    }

    if (tool === 'delete_file') {
      const { target, relPosix } = resolveSafeWorkspacePath(workspaceDir, String(args.path ?? ''));
      if (!fs.existsSync(target)) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `文件不存在: ${relPosix}`,
          output: `File not found: ${relPosix}`,
        };
      }
      const stat = fs.statSync(target);
      if (!stat.isFile()) {
        return {
          ok: false,
          tool,
          path: relPosix,
          summary: `只能删除普通文件，不支持删除目录: ${relPosix}`,
          output: `Path is not a file (directory deletion is not allowed): ${relPosix}`,
        };
      }
      fs.unlinkSync(target);
      return {
        ok: true,
        tool,
        path: relPosix,
        mutated: true,
        summary: `删除文件 ${relPosix}`,
        output: `Deleted ${relPosix}.`,
      };
    }

    return {
      ok: false,
      tool,
      summary: `未处理的工具: ${tool}`,
      output: `Unhandled tool: ${tool}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      tool,
      path: typeof args.path === 'string' ? args.path : undefined,
      summary: `工具执行被拒绝/失败: ${msg}`,
      output: `Error: ${msg}`,
    };
  }
}

export function buildWorkspaceToolsSystemPrompt(
  workspaceDir: string,
  includeNativeHint: boolean
): string {
  const modeNote = includeNativeHint
    ? '你可以直接调用提供的 function tools（list_files / read_file / patch_file / write_file / delete_file）；如果你偏好文本输出，也可以输出 <workspace_tool> JSON 标签。'
    : '请通过以下 XML 标签格式调用工作区文件工具（每次可输出一个或多个标签，等待 Hub 返回 [WORKSPACE_TOOL_RESULT] 后继续）：';

  return [
    '【已手动授权本地工作区文件工具】',
    `当前授权工作目录：${workspaceDir}`,
    '安全边界：所有路径均为相对该工作目录的路径；严禁越界访问、严禁读写 .git 目录、无终端命令执行权限。',
    modeNote,
    '可用工具：',
    '- list_files: {"path": ".", "maxDepth": 4}',
    '- read_file: {"path": "src/example.ts", "startLine": 1, "endLine": 200}',
    '- patch_file: {"path": "src/example.ts", "oldText": "精确原文", "newText": "替换文本", "replaceAll": false}',
    '- write_file: {"path": "src/new.ts", "content": "完整文件内容"}',
    '- delete_file: {"path": "src/old.ts"}',
    '标签格式示例：',
    '<workspace_tool>{"tool":"read_file","args":{"path":"bug.txt"}}</workspace_tool>',
    '全部修改完成后，请直接输出最终中文总结，不要再包含 <workspace_tool> 标签。',
  ].join('\n');
}

export function parseWorkspaceToolBlocks(text: string): WorkspaceToolCallSpec[] {
  const results: WorkspaceToolCallSpec[] = [];
  if (!text) return results;
  const re = /<workspace_tool>\s*([\s\S]*?)\s*<\/workspace_tool>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    let raw = (match[1] || '').trim();
    raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const toolName =
        typeof parsed.tool === 'string'
          ? parsed.tool
          : typeof parsed.name === 'string'
            ? parsed.name
            : '';
      if (!toolName) continue;
      const argsObj =
        parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args)
          ? (parsed.args as Record<string, unknown>)
          : parsed.arguments && typeof parsed.arguments === 'object' && !Array.isArray(parsed.arguments)
            ? (parsed.arguments as Record<string, unknown>)
            : {};
      results.push({ tool: toolName, args: argsObj });
    } catch {
      // Ignore malformed block so model output still flows safely
    }
  }
  return results;
}

export function stripWorkspaceToolBlocks(text: string): string {
  return String(text || '')
    .replace(/<workspace_tool>\s*[\s\S]*?\s*<\/workspace_tool>/gi, '')
    .trim();
}
