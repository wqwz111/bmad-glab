import { proposalHash, validateProposal } from './feedback-core.mjs';

const FENCE = String.fromCharCode(96).repeat(3);

export function renderProposalComment(
  proposal,
  { source_hash: sourceHash, model_profile: modelProfile, model_name: modelName = '' },
) {
  const hash = proposalHash(proposal, {
    source_hash: sourceHash,
    model_profile: modelProfile,
  });
  const lines = [
    '<!-- bmad-glab:feedback-proposal hash=' +
      hash +
      ' source_hash=' +
      sourceHash +
      ' model_profile=' +
      modelProfile +
      ' -->',
    '## bmad-glab 外部反馈提案',
    '',
    `- 分类：${proposal.kind}`,
    `- 标题：${proposal.title}`,
    `- 置信度：${proposal.confidence}`,
    `- 模型：${modelName || modelProfile}`,
    '',
    '### 摘要',
    '',
    proposal.summary,
    '',
    '### 范围',
    '',
    ...(proposal.scope.length ? proposal.scope.map((item) => `- ${item}`) : ['- 无']),
    '',
    '### 非目标',
    '',
    ...(proposal.non_goals.length ? proposal.non_goals.map((item) => `- ${item}`) : ['- 无']),
    '',
    '### 验收条件',
    '',
    ...(proposal.acceptance_criteria.length
      ? proposal.acceptance_criteria.map((item) => `- ${item}`)
      : ['- 无']),
    '',
    '### 风险与依赖',
    '',
    ...(proposal.risks.length ? proposal.risks.map((item) => `- 风险：${item}`) : ['- 风险：无']),
    ...(proposal.dependencies.length
      ? proposal.dependencies.map((item) => `- 依赖：${item}`)
      : ['- 依赖：无']),
    '',
    '### 判定依据',
    '',
    proposal.rationale,
    '',
    `${FENCE}json`,
    JSON.stringify(proposal, null, 2),
    FENCE,
  ];
  return { body: `${lines.join('\n')}\n`, hash };
}

export function parseProposalComments(notes = []) {
  const proposals = [];
  for (const note of notes) {
    if (note?.trusted !== true) continue;
    const body = String(note.body ?? '');
    const marker = body.match(
      /^\s*<!--\s*bmad-glab:feedback-proposal\s+hash=([a-f0-9]{64})\s+source_hash=([a-f0-9]{64})\s+model_profile=([^\s]+)\s*-->/,
    );
    if (!marker) continue;
    const jsonMatch = body.match(new RegExp(`${FENCE}json\\s*([\\s\\S]*?)\\s*${FENCE}`));
    if (!jsonMatch) continue;
    let proposal;
    try {
      proposal = JSON.parse(jsonMatch[1]);
    } catch {
      proposals.push({ valid: false, reason: 'invalid_json', note_id: note.id });
      continue;
    }
    const validation = validateProposal(proposal, { source_hash: marker[2] });
    const expectedHash = proposalHash(proposal, {
      source_hash: marker[2],
      model_profile: marker[3],
    });
    if (!validation.ok) {
      proposals.push({
        valid: false,
        reason: 'proposal_invalid',
        errors: validation.errors,
        note_id: note.id,
      });
      continue;
    }
    if (expectedHash !== marker[1]) {
      proposals.push({ valid: false, reason: 'proposal_hash_mismatch', note_id: note.id });
      continue;
    }
    proposals.push({
      valid: true,
      proposal,
      source_hash: marker[2],
      model_profile: marker[3],
      proposal_hash: marker[1],
      note_id: note.id ?? null,
      created_at: note.created_at ?? '',
    });
  }
  return proposals;
}

export function latestValidProposal(notes = [], sourceHash = '') {
  return (
    parseProposalComments(notes)
      .filter((item) => item.valid && (!sourceHash || item.source_hash === sourceHash))
      .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)))[0] ??
    null
  );
}
