import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GroupChatManager } from '../group-chat';
import type { Hub } from '../hub';
import type { RunRecord } from '../types';

export interface RouteContext {
  hub: Hub;
  groupChat: GroupChatManager;
  host: string;
  port: number;
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  reqUrl: URL;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  sendText: (res: ServerResponse, status: number, text: string, contentType?: string) => void;
  readJsonBody: <T = unknown>(req: IncomingMessage) => Promise<T>;
  sanitizeRunForClient: (run: RunRecord) => unknown;
}
