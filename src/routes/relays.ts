import {
  buildRelayConnectGuide,
  claimRelayHandoff,
  heartbeatRelayAgent,
  renderRelayBoardMarkdown,
  stripHandoffInternalFields,
  submitRelayHandoff,
} from '../handoff-relay';
import type { RouteContext } from './context';

export async function handleRelayRoutes(ctx: RouteContext): Promise<boolean> {
  const {
    hub,
    host,
    port,
    req,
    res,
    method,
    pathname,
    reqUrl,
    sendJson,
    readJsonBody,
    sanitizeRunForClient,
  } = ctx;

  if (method === 'GET' && pathname === '/api/relays') {
    const agentFilter = (reqUrl.searchParams.get('agentId') || '').trim();
    const runs = hub.store.listRuns(Number.MAX_SAFE_INTEGER, { includeDeleted: false });
    const items: Array<{
      runId: string;
      runTitle: string;
      runStatus: string;
      relayBoardPath?: string;
      handoff: unknown;
    }> = [];
    for (const r of runs) {
      for (const h of r.handoffs || []) {
        if (agentFilter && h.toAgentId !== agentFilter) continue;
        if (['waiting_client', 'ready', 'working', 'returned'].includes(h.status)) {
          items.push({
            runId: r.id,
            runTitle: r.title || r.pipelineName,
            runStatus: r.status,
            relayBoardPath: r.relayBoardPath,
            handoff: stripHandoffInternalFields(h),
          });
        }
      }
    }
    sendJson(res, 200, { items });
    return true;
  }

  const relayRunMatch = pathname.match(/^\/api\/relays\/([^/]+)$/);
  if (relayRunMatch && method === 'GET') {
    const runId = decodeURIComponent(relayRunMatch[1]);
    const run = hub.store.getRun(runId);
    if (!run) {
      sendJson(res, 404, { error: 'Run not found' });
      return true;
    }
    const knownSecrets = hub.store
      .listAgents()
      .map((a) => a.config.apiKey)
      .filter((k): k is string => Boolean(k && k.trim()));
    sendJson(res, 200, {
      runId: run.id,
      relayBoardPath: run.relayBoardPath,
      handoffs: (run.handoffs || []).map(stripHandoffInternalFields),
      markdown: renderRelayBoardMarkdown(run, knownSecrets),
    });
    return true;
  }

  const relayOpMatch = pathname.match(
    /^\/api\/relays\/([^/]+)\/handoffs\/([^/]+)\/(heartbeat|claim|submit)$/
  );
  if (relayOpMatch && method === 'POST') {
    const runId = decodeURIComponent(relayOpMatch[1]);
    const handoffId = decodeURIComponent(relayOpMatch[2]);
    const op = relayOpMatch[3];
    const rawBody = await readJsonBody<unknown>(req);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      sendJson(res, 400, { error: '请求体必须是 JSON 对象', code: 'invalid_json_body' });
      return true;
    }
    const body = rawBody as Record<string, unknown>;
    const expectedRev = Object.hasOwn(body, 'expectedRev') ? body.expectedRev : body.rev;
    if (op === 'heartbeat') {
      const handoff = heartbeatRelayAgent(hub, runId, handoffId, { agentId: body.agentId });
      sendJson(res, 200, { ok: true, handoff: stripHandoffInternalFields(handoff) });
      return true;
    }
    if (op === 'claim') {
      const { handoff, run } = claimRelayHandoff(hub, runId, handoffId, {
        agentId: body.agentId,
        expectedRev,
      });
      sendJson(res, 200, {
        ok: true,
        handoff: stripHandoffInternalFields(handoff),
        run: sanitizeRunForClient(run),
      });
      return true;
    }
    const sub = submitRelayHandoff(hub, runId, handoffId, {
      agentId: body.agentId,
      expectedRev,
      content: body.content,
      verdict: body.verdict,
      status: body.status,
      deliverablePaths: body.deliverablePaths,
      deliverableDigest: body.deliverableDigest,
      source: 'file_relay_api',
    });
    sendJson(res, sub.httpStatus, {
      ok: true,
      idempotent: sub.idempotent || false,
      handoff: stripHandoffInternalFields(sub.handoff),
      run: sanitizeRunForClient(sub.run),
    });
    return true;
  }

  const agentRelayGuideMatch = pathname.match(/^\/api\/agents\/([^/]+)\/relay-guide$/);
  if (agentRelayGuideMatch && method === 'GET') {
    const agentId = decodeURIComponent(agentRelayGuideMatch[1]);
    const agent = hub.store.getAgent(agentId);
    if (!agent) {
      sendJson(res, 404, { error: 'Agent not found' });
      return true;
    }
    const hubUrl = `http://${req.headers.host || `${host}:${port}`}`;
    const latestHandoff = hub.store
      .listRuns(Number.MAX_SAFE_INTEGER, { includeDeleted: false })
      .flatMap((r) => r.handoffs || [])
      .filter(
        (h) => h.toAgentId === agentId && ['waiting_client', 'ready', 'returned'].includes(h.status)
      )
      .pop();
    sendJson(res, 200, buildRelayConnectGuide(hubUrl, agent, process.execPath, latestHandoff));
    return true;
  }

  return false;
}
