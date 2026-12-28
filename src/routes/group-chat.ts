import { CHAT_VIBE_PRESETS, type ChatVibeId } from '../group-chat';
import type { RouteContext } from './context';

export async function handleGroupChatRoutes(ctx: RouteContext): Promise<boolean> {
  const { groupChat, req, res, method, pathname, reqUrl, sendJson, readJsonBody } = ctx;

  if (method === 'GET' && pathname === '/api/chat/rooms') {
    sendJson(res, 200, {
      rooms: groupChat.listRooms(),
      vibePresets: CHAT_VIBE_PRESETS,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/chat/rooms') {
    const body = await readJsonBody<{
      name?: string;
      topic?: string;
      vibe?: ChatVibeId;
      customVibePrompt?: string;
      userNickname?: string;
      memberIds?: string[];
      burstLimit?: number;
    }>(req);
    const room = groupChat.createRoom(body);
    sendJson(res, 201, { room });
    return true;
  }

  const chatRoomActionMatch = pathname.match(/^\/api\/chat\/rooms\/([^/]+)\/(messages|start|stop|clear)$/);
  if (chatRoomActionMatch && method === 'POST') {
    const roomId = decodeURIComponent(chatRoomActionMatch[1]);
    const action = chatRoomActionMatch[2];
    if (action === 'messages') {
      const body = await readJsonBody<{
        content?: string;
        mentions?: string[];
        autoContinue?: boolean;
        replyCount?: number;
      }>(req);
      const result = groupChat.postUserMessage(roomId, {
        content: body.content || '',
        mentions: body.mentions,
        autoContinue: body.autoContinue,
        replyCount: body.replyCount,
      });
      sendJson(res, 201, result);
      return true;
    }
    if (action === 'start') {
      const body = await readJsonBody<{
        count?: number;
        topic?: string;
        priorityAgentIds?: string[];
      }>(req);
      const status = groupChat.startBurst(roomId, body);
      sendJson(res, 200, { status });
      return true;
    }
    if (action === 'stop') {
      const status = groupChat.stopBurst(roomId);
      sendJson(res, 200, { status });
      return true;
    }
    if (action === 'clear') {
      const room = groupChat.clearRoomMessages(roomId);
      sendJson(res, 200, { room });
      return true;
    }
  }

  const chatRoomIdMatch = pathname.match(/^\/api\/chat\/rooms\/([^/]+)$/);
  if (chatRoomIdMatch) {
    const roomId = decodeURIComponent(chatRoomIdMatch[1]);
    if (method === 'GET') {
      const room = groupChat.getRoom(roomId);
      if (!room) {
        sendJson(res, 404, { error: `群聊房间「${roomId}」不存在` });
        return true;
      }
      sendJson(res, 200, { room });
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody<{
        name?: string;
        topic?: string;
        vibe?: ChatVibeId;
        customVibePrompt?: string;
        userNickname?: string;
        memberIds?: string[];
        burstLimit?: number;
      }>(req);
      const room = groupChat.updateRoom(roomId, body);
      sendJson(res, 200, { room });
      return true;
    }
    if (method === 'DELETE') {
      groupChat.deleteRoom(roomId);
      sendJson(res, 200, { ok: true, roomId });
      return true;
    }
  }

  const chatMemMatch = pathname.match(/^\/api\/chat\/memories\/([^/]+)$/);
  if (chatMemMatch) {
    const agentId = decodeURIComponent(chatMemMatch[1]);
    if (method === 'GET') {
      const memory = groupChat.getAgentMemorySnapshot(agentId);
      sendJson(res, 200, { memory });
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody<{ target?: string; relPath?: string; content?: string }>(req);
      const memory = groupChat.saveAgentMemoryFile(
        agentId,
        body.relPath || body.target || 'general.txt',
        typeof body.content === 'string' ? body.content : ''
      );
      sendJson(res, 200, { memory });
      return true;
    }
    if (method === 'DELETE') {
      const target =
        reqUrl.searchParams.get('relPath') || reqUrl.searchParams.get('target') || 'general.txt';
      const deleteFile = reqUrl.searchParams.get('delete') === '1';
      const memory = groupChat.clearAgentMemoryFile(agentId, target, deleteFile);
      sendJson(res, 200, { memory });
      return true;
    }
  }

  return false;
}
