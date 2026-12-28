import {
  aggregateObservabilityUsage,
  buildRedactedDiagnosticsBundle,
} from '../orchestrator/usage';
import type { RouteContext } from './context';

export async function handleSystemRoutes(ctx: RouteContext): Promise<boolean> {
  const { hub, res, method, pathname, sendJson } = ctx;

  if (method === 'GET' && pathname === '/api/observability/usage') {
    const report = aggregateObservabilityUsage(
      hub.store.listRuns(Number.MAX_SAFE_INTEGER, { includeDeleted: false }),
      hub.store.listAgents(),
      hub.store.listPipelines()
    );
    sendJson(res, 200, report);
    return true;
  }

  if (method === 'GET' && pathname === '/api/observability/diagnostics') {
    sendJson(res, 200, buildRedactedDiagnosticsBundle(hub));
    return true;
  }

  return false;
}
