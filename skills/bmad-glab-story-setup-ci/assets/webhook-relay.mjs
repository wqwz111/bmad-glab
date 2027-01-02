#!/usr/bin/env node
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

function safeEqual(left, right) {
  const a = Buffer.from(String(left ?? ''));
  const b = Buffer.from(String(right ?? ''));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function tokenMatches(headers, secret) {
  const supplied = headers['x-gitlab-token'] ?? headers['X-Gitlab-Token'] ?? '';
  return Boolean(secret) && safeEqual(supplied, secret);
}

function positiveIssueIid(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (!/^[1-9]\d*$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function validateWebhook({ headers, payload, secret, allowedProjects }) {
  if (!tokenMatches(headers, secret)) return { ok: false, status: 401, reason: 'invalid_token' };
  if (!payload || typeof payload !== 'object')
    return { ok: false, status: 400, reason: 'invalid_payload' };
  const kind = payload.object_kind;
  if (!['issue', 'note'].includes(kind)) {
    return { ok: false, status: 400, reason: 'unsupported_object_kind' };
  }
  const project = payload.project?.path_with_namespace ?? '';
  if (!project || !allowedProjects?.length || !allowedProjects.includes(project)) {
    return { ok: false, status: 403, reason: 'project_not_allowed' };
  }
  if (kind === 'note' && !payload.issue) {
    return { ok: false, status: 400, reason: 'issue_note_required' };
  }
  // GitLab issue hooks put IID on object_attributes; note hooks include issue.
  const issueIid = positiveIssueIid(
    payload.issue?.iid ?? payload.object_attributes?.iid ?? payload.issue_iid,
  );
  if (!issueIid) return { ok: false, status: 400, reason: 'missing_issue_iid' };
  const action = payload.object_attributes?.action ?? payload.action ?? '';
  return {
    ok: true,
    status: 202,
    event: {
      kind,
      event_project: project,
      issue_iid: issueIid,
      action,
      delivery: payload.object_attributes?.id ?? '',
    },
  };
}

export async function triggerPipeline({ event, apiUrl, projectId, ref, token, fetchImpl = fetch }) {
  const body = new URLSearchParams();
  body.set('token', token);
  body.set('ref', ref);
  body.set('variables[BMAD_GLAB_EVENT_KIND]', event.kind);
  body.set('variables[BMAD_GLAB_EVENT_PROJECT]', event.event_project);
  body.set('variables[BMAD_GLAB_EVENT_ISSUE_IID]', String(event.issue_iid));
  body.set('variables[BMAD_GLAB_EVENT_ACTION]', event.action);
  const baseUrl = apiUrl.endsWith('/') ? apiUrl.slice(0, -1) : apiUrl;
  const response = await fetchImpl(
    `${baseUrl}/projects/${encodeURIComponent(projectId)}/trigger/pipeline`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    },
  );
  if (!response.ok) throw new Error(`pipeline trigger failed: HTTP ${response.status}`);
  return response.json();
}

export function createRelayServer({
  secret,
  allowedProjects,
  apiUrl,
  projectId,
  ref,
  triggerToken,
  fetchImpl,
}) {
  return http.createServer(async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405).end('method not allowed');
      return;
    }
    if (!tokenMatches(request.headers, secret)) {
      response.writeHead(401).end('invalid_token');
      return;
    }
    const declaredLength = Number(request.headers['content-length'] ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > 1_048_576) {
      response.writeHead(413).end('payload too large');
      return;
    }
    const chunks = [];
    let received = 0;
    try {
      for await (const chunk of request) {
        received += chunk.length;
        if (received > 1_048_576) {
          response.writeHead(413).end('payload too large');
          return;
        }
        chunks.push(chunk);
      }
    } catch {
      if (!response.headersSent) response.writeHead(400).end('request read failed');
      return;
    }
    let payload;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      response.writeHead(400).end('invalid json');
      return;
    }
    const check = validateWebhook({ headers: request.headers, payload, secret, allowedProjects });
    if (!check.ok) {
      response.writeHead(check.status).end(check.reason);
      return;
    }
    try {
      const result = await triggerPipeline({
        event: check.event,
        apiUrl,
        projectId,
        ref,
        token: triggerToken,
        fetchImpl,
      });
      response
        .writeHead(202, { 'content-type': 'application/json' })
        .end(JSON.stringify({ ok: true, pipeline: result }));
    } catch (error) {
      response.writeHead(502).end(String(error.message || error));
    }
  });
}

function parseArgs(argv) {
  const options = { port: 8080 };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--port') options.port = Number(argv[++index]);
    else if (value === '--project-id') options.projectId = argv[++index];
    else if (value === '--ref') options.ref = argv[++index];
    else if (value === '--api-url') options.apiUrl = argv[++index];
    else if (value === '--allowed-projects')
      options.allowedProjects = argv[++index].split(',').filter(Boolean);
    else if (value === '--help' || value === '-h') options.help = true;
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'usage: webhook-relay.mjs --project-id <id> --ref <branch> --api-url <url> [--port 8080]',
    );
  } else if (
    !options.allowedProjects?.length ||
    !options.projectId ||
    !process.env.BMAD_RELAY_SECRET ||
    !process.env.BMAD_GLAB_TRIGGER_TOKEN
  ) {
    process.stderr.write(
      'BMAD_RELAY_SECRET, BMAD_GLAB_TRIGGER_TOKEN, --project-id and --allowed-projects are required\n',
    );
    process.exitCode = 2;
  } else {
    const server = createRelayServer({
      secret: process.env.BMAD_RELAY_SECRET,
      allowedProjects: options.allowedProjects ?? [],
      apiUrl: options.apiUrl ?? process.env.CI_API_V4_URL,
      projectId: options.projectId,
      ref: options.ref ?? 'main',
      triggerToken: process.env.BMAD_GLAB_TRIGGER_TOKEN,
    });
    server.listen(options.port, () => console.log(`bmad-glab relay listening on ${options.port}`));
  }
}
