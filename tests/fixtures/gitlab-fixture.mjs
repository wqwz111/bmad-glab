import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../..');
const FAKE_GLAB = path.join(HERE, 'fake-glab.mjs');

export function makeState({
  codeProject = 'platform/code-repo',
  issueProject = 'platform/issue-tracker',
} = {}) {
  const host = 'gitlab.example.com';
  return {
    calls: [],
    projects: {
      [`${host}/${codeProject}`]: {
        id: 100,
        path_with_namespace: codeProject,
        default_branch: 'main',
        namespace: { id: 10 },
        members: { 1: { access_level: 50 }, 2: { access_level: 30 } },
        issues: {},
        notes: {},
        closed_by: {},
        merge_requests: {},
        pipelines: {},
        pipeline_jobs: {},
        pipeline_bridges: {},
        labels: {},
        milestones: {},
      },
      [`${host}/${issueProject}`]: {
        id: 101,
        path_with_namespace: issueProject,
        default_branch: 'main',
        namespace: { id: 10 },
        members: { 1: { access_level: 50 }, 2: { access_level: 30 }, 3: { access_level: 20 } },
        issues: {},
        notes: {},
        closed_by: {},
        merge_requests: {},
        pipelines: {},
        pipeline_jobs: {},
        pipeline_bridges: {},
        labels: {},
        milestones: {},
      },
    },
  };
}

export function addIssue(state, projectName, issue) {
  const key = Object.keys(state.projects).find((item) => item.endsWith(`/${projectName}`));
  const project = state.projects[key];
  project.issues ??= {};
  project.notes ??= {};
  project.closed_by ??= {};
  project.issues[String(issue.iid)] = {
    state: 'opened',
    labels: ['story', 'backlog'],
    assignees: [{ id: 1, username: 'maintainer' }],
    author: { id: 1, username: 'maintainer' },
    description: '',
    ...issue,
    project_id: project.id,
    web_url: `https://gitlab.example.com/${projectName}/-/issues/${issue.iid}`,
  };
  project.notes[String(issue.iid)] ??= [];
  project.closed_by[String(issue.iid)] ??= [];
  return project.issues[String(issue.iid)];
}

export function addMergeRequest(state, projectName, mr) {
  const key = Object.keys(state.projects).find((item) => item.endsWith(`/${projectName}`));
  const project = state.projects[key];
  project.merge_requests ??= {};
  project.merge_requests[String(mr.iid)] = {
    id: mr.iid,
    iid: mr.iid,
    state: 'opened',
    draft: false,
    target_project_id: project.id,
    source_project_id: project.id,
    detailed_merge_status: 'mergeable',
    has_conflicts: false,
    merged_at: null,
    labels: [],
    author: { id: 1, username: 'maintainer' },
    head_pipeline: null,
    ...mr,
    web_url: mr.web_url || `https://gitlab.example.com/${projectName}/-/merge_requests/${mr.iid}`,
  };
  return project.merge_requests[String(mr.iid)];
}

export function setupFakeGlab(state) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fake-glab-'));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const target = path.join(bin, 'glab');
  symlinkSync(FAKE_GLAB, target);
  chmodSync(FAKE_GLAB, 0o755);
  const statePath = path.join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return {
    dir,
    bin,
    statePath,
    env: {
      ...process.env,
      PATH: bin + path.delimiter + (process.env.PATH || ''),
      FAKE_GLAB_STATE: statePath,
      GITLAB_HOST: 'gitlab.example.com',
    },
    readState() {
      return JSON.parse(readFileSync(statePath, 'utf8'));
    },
    writeState(next) {
      writeFileSync(statePath, JSON.stringify(next, null, 2));
    },
  };
}

export function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export function createTempProject({
  codeProject = 'platform/code-repo',
  issueProject = 'platform/issue-tracker',
  trackerId = '42',
  issueTitle = 'Build GitLab delivery flow',
  issueDescription = '# Story\n\n## Description\n\nImplement it.\n\n## Requirements\n\n- Works.\n\n## Verification\n\nVerify: test.\n',
  issueLabels = ['story', 'backlog'],
  crossProject = false,
} = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-glab-project-'));
  const effectiveCodeProject = crossProject ? codeProject : issueProject;
  mkdirSync(path.join(root, '_bmad/custom'), { recursive: true });
  cpSync(path.join(REPO_ROOT, '_bmad/scripts'), path.join(root, '_bmad/scripts'), {
    recursive: true,
  });
  cpSync(path.join(REPO_ROOT, '_bmad/method'), path.join(root, '_bmad/method'), {
    recursive: true,
  });
  writeFileSync(
    path.join(root, '_bmad/config.toml'),
    '[core]\nproject_name = "demo"\noutput_folder = "{project-root}/_bmad-output"\n\n[modules.tea]\ntest_artifacts = "{project-root}/_bmad-output/test-artifacts"\n\n[modules.bmad-glab]\nworktree_root = "{project-root}/../{directory_name}-worktrees"\n',
  );
  writeFileSync(
    path.join(root, '_bmad/custom/ticketing-store-config.toml'),
    '[tickets]\nstore = "gitlab"\nrepo = "' +
      (crossProject ? issueProject : '') +
      '"\nhost = "gitlab.example.com"\n',
  );
  writeFileSync(
    path.join(root, '_bmad/custom/glab-intake.toml'),
    readFileSync(path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/assets/glab-intake.toml')),
  );
  writeFileSync(
    path.join(root, '_bmad/custom/config.user.toml'),
    '[core]\nactive_initiative = "initiative-demo"\n',
  );
  mkdirSync(path.join(root, '_bmad-output/test-artifacts'), { recursive: true });
  writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n_bmad-output/test-artifacts/\n');
  const base = path.join(root, '_bmad-output/initiative-demo');
  const epic = path.join(base, 'tickets/epic-demo');
  const tickets = path.join(epic, 'tickets');
  mkdirSync(tickets, { recursive: true });
  writeFileSync(
    path.join(base, 'initiative-demo.md'),
    '---\ntracker_id: ""\ntype: initiative\ntitle: "Demo"\nparent: ""\ncovers: []\nokrs: []\nsources: []\ncompanions: []\nafter: []\nrisk: medium\n---\n\n# Demo\n\n## Description\n\nDemo.\n',
  );
  writeFileSync(
    path.join(base, 'tickets/tickets.toml'),
    '[[epic]]\nid = 1\nslug = "epic-demo"\ntitle = "Demo epic"\ndescription = "Demo."\ncovers = []\nokrs = []\n',
  );
  writeFileSync(
    path.join(epic, 'epic-demo.md'),
    '---\ntracker_id: "41"\nremote: "https://gitlab.example.com/' +
      issueProject +
      '/-/issues/41"\ntracker_status: "backlog"\norigin: "planned_issue"\nadmitted_at: "2027-01-01T00:00:00Z"\nadmitted_from_hash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"\ntype: epic\ntitle: "Demo epic"\nparent: "initiative-demo"\ncovers: []\nokrs: []\ninvariants: []\nsources: []\ncompanions: []\nafter: []\nrefined: true\nrisk: medium\n---\n\n# Demo epic\n\n## Requirements\n\n- Demo requirement.\n',
  );
  writeFileSync(
    path.join(tickets, 'tickets.toml'),
    '[[entry]]\nid = 1\ntype = "story"\ntitle = ' +
      JSON.stringify(issueTitle) +
      '\ndescription = "Demo story."\nverify = "Verify: test."\ncovers = []\nokrs = []\ninvariants = []\nafter = []\nhitl = false\nrisk = "medium"\nrefine = true\n',
  );
  writeFileSync(
    path.join(tickets, 'story-demo.md'),
    '---\ntracker_id: ' +
      JSON.stringify(trackerId) +
      '\nremote: "https://gitlab.example.com/' +
      issueProject +
      '/-/issues/' +
      trackerId +
      '"\nid: 1\norigin: "planned_issue"\nadmitted_at: "2027-01-01T00:00:00Z"\nadmitted_from_hash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"\ntype: story\ntitle: ' +
      JSON.stringify(issueTitle) +
      '\nparent: "epic-demo"\ncovers: []\nokrs: []\ninvariants: []\ncontext: []\nafter: []\nassignee: "maintainer"\nrefined: true\nhitl: false\nrisk: "medium"\n---\n\n# ' +
      issueTitle +
      '\n\n## Description\n\nDemo story.\n\n## Requirements\n\n- Works.\n\n## Verification\n\nVerify: test.\n',
  );
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'chore: initialize fixture');
  const bare = `${root}-remote.git`;
  execFileSync('git', ['init', '--bare', '--initial-branch=main', bare], {
    stdio: 'ignore',
  });
  execFileSync('git', ['--git-dir', bare, 'config', 'receive.advertisePushOptions', 'true'], {
    stdio: 'ignore',
  });
  git(root, 'remote', 'add', 'origin', `https://gitlab.example.com/${effectiveCodeProject}.git`);
  git(
    root,
    'config',
    `url.${bare}.insteadOf`,
    `https://gitlab.example.com/${effectiveCodeProject}.git`,
  );
  git(
    root,
    'config',
    `url.${bare}.pushInsteadOf`,
    `https://gitlab.example.com/${effectiveCodeProject}.git`,
  );
  git(
    root,
    'config',
    '--add',
    `url.${bare}.insteadOf`,
    `https://oauth2@gitlab.example.com/${effectiveCodeProject}.git`,
  );
  git(
    root,
    'config',
    '--add',
    `url.${bare}.pushInsteadOf`,
    `https://oauth2@gitlab.example.com/${effectiveCodeProject}.git`,
  );
  git(root, 'push', '-u', 'origin', 'main');
  const state = makeState({ codeProject: effectiveCodeProject, issueProject });
  addIssue(state, issueProject, {
    iid: 41,
    title: 'Demo epic',
    labels: ['epic', 'backlog'],
  });
  addIssue(state, issueProject, {
    iid: Number(trackerId),
    title: issueTitle,
    description: issueDescription,
    labels: issueLabels,
  });
  const glab = setupFakeGlab(state);
  return { root, state, glab, bare, codeProject: effectiveCodeProject, issueProject };
}
