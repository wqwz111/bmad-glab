#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const statePath = process.env.FAKE_GLAB_STATE;
if (!statePath || !existsSync(statePath)) {
  process.stderr.write('FAKE_GLAB_STATE is not configured\n');
  process.exit(1);
}
const state = JSON.parse(readFileSync(statePath, 'utf8'));
state.calls ??= [];
state.projects ??= {};

const args = process.argv.slice(2);
if (args[0] !== 'api') {
  process.stderr.write(`fake glab only implements api: ${args.join(' ')}\n`);
  process.exit(2);
}
let method = 'GET';
let endpoint = '';
let input = '';
for (let index = 1; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--method' || arg === '-X') method = args[++index].toUpperCase();
  else if (arg === '--header' || arg === '-H') index += 1;
  else if (arg === '--input') {
    const source = args[++index];
    input = source === '-' ? readFileSync(0, 'utf8') : readFileSync(source, 'utf8');
  } else if (!arg.startsWith('-') && !endpoint) endpoint = arg;
}
const token = process.env.GITLAB_TOKEN || '';
state.calls.push({
  method,
  endpoint,
  host: process.env.GITLAB_HOST || '',
  token_present: Boolean(token),
  token_key: token ? token.split(':')[0] : '',
  token_sha256: token ? createHash('sha256').update(token).digest('hex').slice(0, 12) : '',
  env_keys: Object.keys(process.env).sort(),
});
const body = input ? JSON.parse(input) : null;

function save() {
  const temporary = `${statePath}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temporary, statePath);
}
function fail(status, message) {
  save();
  process.stderr.write(`${status} ${message}\n`);
  process.exit(2);
}
function findProject(id) {
  const decoded = decodeURIComponent(id);
  if (state.projects[decoded]) return { key: decoded, data: state.projects[decoded] };
  for (const [key, data] of Object.entries(state.projects)) {
    if (data.id === Number(decoded) || key.endsWith(`/${decoded}`)) return { key, data };
  }
  return null;
}
function projectUrl(project) {
  const [host, ...parts] = project.key.split('/');
  return `https://${host}/${parts.join('/')}`;
}
function nextIid(collection) {
  return Math.max(0, ...Object.keys(collection).map(Number)) + 1;
}
function issueFor(project, iid) {
  return project.data.issues?.[String(iid)] ?? null;
}
function mrFor(project, iid) {
  return project.data.merge_requests?.[String(iid)] ?? null;
}
function normalizeMr(project, mr) {
  return {
    ...mr,
    web_url: mr.web_url || `${projectUrl(project)}/-/merge_requests/${mr.iid}`,
  };
}
function normalizeIssue(project, issue) {
  return {
    ...issue,
    web_url: issue.web_url || `${projectUrl(project)}/-/issues/${issue.iid}`,
  };
}
function matchClosing(description, sourceProject) {
  const refs = [];
  const cross =
    /\b(?:closes?|close[sd]?|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?)\s+(?:issues?\s+)?([A-Za-z0-9_.~/-]+)#(\d+)/gi;
  for (const match of String(description ?? '').matchAll(cross)) {
    refs.push([match[1], Number(match[2])]);
  }
  const local =
    /\b(?:closes?|close[sd]?|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?)\s+(?:issues?\s+)?#(\d+)/gi;
  const sourcePath = sourceProject.key.split('/').slice(1).join('/');
  for (const match of String(description ?? '').matchAll(local)) {
    refs.push([sourcePath, Number(match[1])]);
  }
  return refs;
}

const [rawPath, rawQuery = ''] = endpoint.split('?');
const query = new URLSearchParams(rawQuery);
const match = rawPath.replace(/^\/+/, '').match(/^projects\/([^/]+)(?:\/(.*))?$/);
if (!match) fail(404, `unsupported endpoint ${endpoint}`);
const project = findProject(match[1]);
if (!project) fail(404, 'project not found');
const rest = match[2] ?? '';
let result = null;

if (rest === '' && method === 'GET') {
  result = {
    ...project.data,
    path_with_namespace:
      project.data.path_with_namespace || project.key.split('/').slice(1).join('/'),
  };
} else if (rest === 'issues' && method === 'GET') {
  const wantedState = query.get('state') || 'opened';
  const search = (query.get('search') || '').toLowerCase();
  const labels = (query.get('labels') || '').split(',').filter(Boolean);
  result = Object.values(project.data.issues ?? {})
    .map((issue) => normalizeIssue(project, issue))
    .filter((issue) => wantedState === 'all' || issue.state === wantedState)
    .filter((issue) => !search || String(issue.title).toLowerCase().includes(search))
    .filter((issue) => labels.every((label) => (issue.labels ?? []).includes(label)));
} else if (rest === 'issues' && method === 'POST') {
  const iid = nextIid(project.data.issues ?? {});
  project.data.issues ??= {};
  const payload = body ?? {};
  const issue = normalizeIssue(project, {
    iid,
    project_id: project.data.id,
    title: payload.title,
    description: payload.description ?? '',
    state: 'opened',
    labels: String(payload.labels ?? '')
      .split(',')
      .filter(Boolean),
    assignees: (payload.assignee_ids ?? []).map((id) => ({ id, username: `user-${id}` })),
    author: { id: 1, username: 'maintainer' },
    milestone: payload.milestone_id ?? null,
    links: [],
  });
  project.data.issues[String(iid)] = issue;
  project.data.closed_by ??= {};
  project.data.closed_by[String(iid)] = [];
  result = issue;
} else if (/^issues\/(\d+)$/.test(rest)) {
  const iid = Number(rest.match(/^issues\/(\d+)$/)[1]);
  const issue = issueFor(project, iid);
  if (!issue) fail(404, 'issue not found');
  if (method === 'GET') {
    if (state.race?.issue_iid === iid) {
      state.race.count = (state.race.count ?? 0) + 1;
      if (state.race.count >= 2) issue.description = state.race.description;
    }
    result = normalizeIssue(project, issue);
  } else if (method === 'PUT') {
    if (body.title !== undefined) issue.title = body.title;
    if (body.description !== undefined) issue.description = body.description;
    if (body.labels !== undefined) issue.labels = String(body.labels).split(',').filter(Boolean);
    if (body.assignee_ids !== undefined) {
      issue.assignees = body.assignee_ids.map((id) => ({ id, username: `user-${id}` }));
      issue.assignee = issue.assignees[0] ?? null;
    }
    if (body.state_event === 'close') issue.state = 'closed';
    if (body.state_event === 'reopen') issue.state = 'opened';
    result = normalizeIssue(project, issue);
  }
} else if (/^issues\/(\d+)\/notes$/.test(rest)) {
  const iid = Number(rest.match(/^issues\/(\d+)\/notes$/)[1]);
  if (!issueFor(project, iid)) fail(404, 'issue not found');
  project.data.notes ??= {};
  project.data.notes[String(iid)] ??= [];
  if (method === 'GET') result = project.data.notes[String(iid)];
  else if (method === 'POST') {
    const note = {
      id: nextIid(Object.fromEntries(project.data.notes[String(iid)].map((n) => [n.id, n]))),
      body: body.body,
      author: { id: 1, username: 'maintainer' },
      created_at: new Date(
        Date.UTC(2027, 0, 1, 0, 0, project.data.notes[String(iid)].length),
      ).toISOString(),
    };
    project.data.notes[String(iid)].push(note);
    result = note;
  }
} else if (/^issues\/(\d+)\/links$/.test(rest)) {
  const iid = Number(rest.match(/^issues\/(\d+)\/links$/)[1]);
  const issue = issueFor(project, iid);
  if (!issue) fail(404, 'issue not found');
  issue.links ??= [];
  if (method === 'GET') result = issue.links;
  else if (method === 'POST') {
    const targetProject = findProject(body.target_project_id);
    if (!/^\d+$/.test(String(body.target_project_id ?? ''))) {
      fail(400, 'target_project_id must be numeric');
    }
    if (!targetProject) fail(404, 'target project not found');
    const targetIssue = issueFor(targetProject, body.target_issue_iid);
    if (!targetIssue) fail(404, 'target issue not found');
    const link = {
      issue_link_id: issue.links.length + 1,
      iid: Number(body.target_issue_iid),
      project_id: targetProject.data.id,
      state: targetIssue.state,
      link_type: body.link_type || 'relates_to',
    };
    issue.links.push(link);
    result = link;
  }
} else if (/^issues\/(\d+)\/closed_by$/.test(rest)) {
  const iid = Number(rest.match(/^issues\/(\d+)\/closed_by$/)[1]);
  project.data.closed_by ??= {};
  result = project.data.closed_by[String(iid)] ?? [];
} else if (rest === 'labels' && method === 'GET') {
  result = Object.entries(project.data.labels ?? {}).map(([name, color]) => ({ name, color }));
} else if (/^labels\//.test(rest) && method === 'DELETE') {
  const name = decodeURIComponent(rest.slice('labels/'.length));
  delete project.data.labels?.[name];
  result = {};
} else if (rest === 'milestones' && method === 'GET') {
  result = Object.values(project.data.milestones ?? {});
} else if (rest === 'milestones' && method === 'POST') {
  project.data.milestones ??= {};
  const iid = nextIid(project.data.milestones);
  project.data.milestones[String(iid)] = {
    id: iid,
    iid,
    title: body.title,
    description: body.description ?? '',
    state: 'active',
    web_url: `${projectUrl(project)}/-/milestones/${iid}`,
  };
  result = project.data.milestones[String(iid)];
} else if (/^members\/all\/(\d+)$/.test(rest) && method === 'GET') {
  const userId = rest.match(/^members\/all\/(\d+)$/)[1];
  const member = project.data.members?.[userId];
  if (!member) fail(404, 'not found');
  result = member;
} else if (/^merge_requests$/.test(rest) && method === 'GET') {
  const source = query.get('source_branch');
  result = Object.values(project.data.merge_requests ?? {})
    .map((mr) => normalizeMr(project, mr))
    .filter((mr) => !source || mr.source_branch === source);
} else if (rest === 'merge_requests' && method === 'POST') {
  project.data.merge_requests ??= {};
  const iid = nextIid(project.data.merge_requests);
  let sha = '';
  try {
    sha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
  } catch {
    sha = '0'.repeat(40);
  }
  const mr = normalizeMr(project, {
    id: iid,
    iid,
    title: body.title,
    description: body.description ?? '',
    state: 'opened',
    draft: /^Draft:/i.test(body.title ?? ''),
    source_branch: body.source_branch,
    target_branch: body.target_branch,
    source_project_id: project.data.id,
    target_project_id: project.data.id,
    sha,
    merged_at: null,
    merge_commit_sha: null,
    detailed_merge_status: 'mergeable',
    has_conflicts: false,
    head_pipeline: null,
    labels: String(body.labels ?? '')
      .split(',')
      .filter(Boolean),
    author: { id: 1, username: 'maintainer' },
    changed_files: [],
  });
  try {
    const target = body.target_branch || project.data.default_branch || 'main';
    mr.changed_files = execFileSync('git', ['diff', '--name-only', `${target}..HEAD`], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
      .split(/\r?\n/)
      .filter(Boolean);
  } catch {
    mr.changed_files = state.auto_changed_files ?? [];
  }
  if (state.auto_pipeline) {
    const pipelineId = 800 + iid;
    project.data.pipelines ??= {};
    project.data.pipeline_jobs ??= {};
    project.data.pipelines[String(pipelineId)] = {
      id: pipelineId,
      sha: mr.sha,
      status: state.auto_pipeline.status ?? 'success',
    };
    project.data.pipeline_jobs[String(pipelineId)] = state.auto_pipeline.jobs ?? [
      { id: 1, name: 'test', status: 'success' },
    ];
    mr.head_pipeline = {
      id: pipelineId,
      status: state.auto_pipeline.status ?? 'success',
    };
  }
  project.data.merge_requests[String(iid)] = mr;
  result = mr;
} else if (/^merge_requests\/(\d+)\/changes$/.test(rest) && method === 'GET') {
  const iid = Number(rest.match(/^merge_requests\/(\d+)\/changes$/)[1]);
  const mr = mrFor(project, iid);
  if (!mr) fail(404, 'merge request not found');
  result = {
    changes: (mr.changed_files ?? []).map((file) => ({ old_path: file, new_path: file })),
  };
} else if (/^merge_requests\/(\d+)\/notes$/.test(rest)) {
  const iid = Number(rest.match(/^merge_requests\/(\d+)\/notes$/)[1]);
  if (!mrFor(project, iid)) fail(404, 'merge request not found');
  project.data.merge_request_notes ??= {};
  project.data.merge_request_notes[String(iid)] ??= [];
  if (method === 'GET') result = project.data.merge_request_notes[String(iid)];
  else if (method === 'POST') {
    const note = {
      id: nextIid(
        Object.fromEntries(
          project.data.merge_request_notes[String(iid)].map((item) => [item.id, item]),
        ),
      ),
      body: body.body,
      author: { id: 1, username: 'maintainer' },
      created_at: new Date().toISOString(),
    };
    project.data.merge_request_notes[String(iid)].push(note);
    result = note;
  }
} else if (/^merge_requests\/(\d+)$/.test(rest)) {
  const iid = Number(rest.match(/^merge_requests\/(\d+)$/)[1]);
  const mr = mrFor(project, iid);
  if (!mr) fail(404, 'merge request not found');
  if (method === 'GET') result = normalizeMr(project, mr);
  else if (method === 'PUT') {
    if (body.title !== undefined) mr.title = body.title;
    if (body.description !== undefined) mr.description = body.description;
    if (body.labels !== undefined) mr.labels = String(body.labels).split(',').filter(Boolean);
    result = normalizeMr(project, mr);
  }
} else if (/^merge_requests\/(\d+)\/merge$/.test(rest) && method === 'PUT') {
  const iid = Number(rest.match(/^merge_requests\/(\d+)\/merge$/)[1]);
  const mr = mrFor(project, iid);
  if (!mr) fail(404, 'merge request not found');
  if (body.sha !== mr.sha) fail(409, 'sha mismatch');
  mr.state = 'merged';
  mr.merged_at = '2027-01-01T00:00:00Z';
  mr.merge_commit_sha = body.sha;
  mr.detailed_merge_status = 'merged';
  if (project.data.pipelines?.[String(mr.head_pipeline?.id)]) {
    project.data.pipelines[String(mr.head_pipeline.id)].status = 'success';
  }
  for (const [path, issueIid] of matchClosing(mr.description, project)) {
    for (const [otherKey, other] of Object.entries(state.projects)) {
      const otherPath = other.path_with_namespace || otherKey.split('/').slice(1).join('/');
      if (otherPath === path) {
        const closed = other.issues?.[String(issueIid)];
        if (closed) {
          closed.state = 'closed';
          closed.labels = (closed.labels ?? []).filter(
            (label) => !['backlog', 'in-progress', 'review'].includes(label),
          );
          other.closed_by ??= {};
          other.closed_by[String(issueIid)] ??= [];
          const copied = {
            ...mr,
            project_id: project.data.id,
            web_url: normalizeMr(project, mr).web_url,
          };
          if (!other.closed_by[String(issueIid)].some((item) => item.iid === mr.iid)) {
            other.closed_by[String(issueIid)].push(copied);
          }
        }
      }
    }
  }
  result = normalizeMr(project, mr);
} else if (rest === 'pipelines' && method === 'GET') {
  const sha = query.get('sha');
  result = Object.values(project.data.pipelines ?? {}).filter(
    (pipeline) => !sha || pipeline.sha === sha,
  );
} else if (/^pipelines\/(\d+)\/jobs$/.test(rest)) {
  const pid = rest.match(/^pipelines\/(\d+)\/jobs$/)[1];
  result = project.data.pipeline_jobs?.[pid] ?? [];
} else if (/^pipelines\/(\d+)\/bridges$/.test(rest)) {
  const pid = rest.match(/^pipelines\/(\d+)\/bridges$/)[1];
  result = project.data.pipeline_bridges?.[pid] ?? [];
} else if (/^groups\/(\d+)\/members\/all\/(\d+)$/.test(rest)) {
  result = null;
} else {
  fail(404, `unsupported endpoint ${method} ${rest}`);
}

if (method === 'GET' && Array.isArray(result) && query.has('page')) {
  const page = Math.max(1, Number(query.get('page')) || 1);
  const perPage = Math.max(1, Number(query.get('per_page')) || 20);
  result = result.slice((page - 1) * perPage, page * perPage);
}
save();
process.stdout.write(`${JSON.stringify(result)}\n`);
