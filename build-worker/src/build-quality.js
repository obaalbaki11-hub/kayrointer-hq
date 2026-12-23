import { applyOp, createParser, toMarkup, docSize } from '../../build/doc.js';
import { reviewBuild, streamText } from './ai.js';
import { EDIT_SYSTEM, editUser } from './prompts.js';
import { structuralIssues, qualityReport } from './quality.js';

/** Review, at most one repair, then check the result. Model checks are not runtime tests. */
export async function improveDraft(env, context, {
  mode = 'generate', truncated = false, duplicateIds = [], extraIssues = [], send = () => {},
  onCall = async () => {}, canCall = async () => true,
  review = reviewBuild, stream = streamText,
} = {}) {
  let doc = context.doc;
  const plannedStructure = mode === 'generate' ? context.plan : null;
  const observedFlags = { truncated, duplicateIds };
  const explicitIssues = (Array.isArray(extraIssues) ? extraIssues : []).slice(0, 20).map(i => ({
    section_id: typeof i?.section_id === 'string' ? i.section_id.slice(0, 80) : '',
    problem: typeof i?.problem === 'string' ? i.problem.slice(0, 400) : 'An operation could not be applied.',
    fix: typeof i?.fix === 'string' ? i.fix.slice(0, 400) : 'Complete the requested change.',
  }));
  const assess = async (candidate, retainObserved = true) => {
    let result = null, checked = false;
    if (env.AI_REVIEW_ENABLED === '1' && await canCall()) {
      send('step', { text: 'Checking the brief and the result' });
      try {
        const r = await review(env, { ...context, doc: candidate });
        await onCall(r.call);
        result = r.data;
        checked = env.KB_MOCK !== '1';
      } catch (err) { if (err.call) await onCall(err.call); }
    }
    const current = structuralIssues(candidate, plannedStructure);
    const observed = retainObserved ? structuralIssues(candidate, null, observedFlags).filter(i =>
      i.problem === 'The model output ended before it was complete.' || i.problem.includes('was emitted more than once.')) : [];
    const flags = retainObserved ? [...observed, ...explicitIssues] : [];
    return {
      report: qualityReport(context.plan, result, [...current, ...flags], { checked }),
      unflagged: qualityReport(context.plan, result, current, { checked }),
      structure: current,
    };
  };
  let assessed = await assess(doc);
  let quality = assessed.report;
  let repaired = false;
  if (quality.issues.length && env.AI_REVIEW_ENABLED === '1' && await canCall()) {
    send('step', { text: 'Fixing missing details' });
    let candidate = JSON.parse(JSON.stringify(doc));
    let applied = 0, invalid = false, cut = false;
    const event = e => {
      if (e.type === 'truncated' || (e.type === 'block' && e.name === 'refuse')) invalid = true;
      if (e.type !== 'block' || e.name !== 'op') return;
      if (e.words?.[0] === 'text') { invalid = true; return; }
      const r = applyOp(candidate, { words: e.words, attrs: e.attrs, body: e.body }, context.pageSlug || 'home');
      if (r.error) invalid = true;
      else { candidate = r.doc; applied++; }
    };
    let parser = createParser(event);
    try {
      const full = new Set(doc.pages.flatMap(p => p.sections.map(s => `${p.slug}/${s.id}`)));
      const r = await stream(env, { tier: 'strong', purpose: 'quality-repair', system: EDIT_SYSTEM,
        effort: env.EDIT_EFFORT || 'high', user: editUser({ markup: toMarkup(doc, full),
          originalBrief: context.originalBrief, plan: context.plan, history: context.history, knowledge: context.knowledge,
          pageSlug: context.pageSlug || 'home', today: new Date().toISOString().slice(0, 10),
          instruction: `Complete the customer's request: ${context.instruction || context.originalBrief}\nFix these specific review findings without changing unrelated content or pretending unavailable integrations work:\n${JSON.stringify(quality.issues)}\nUse complete replace/insert operations when a patch would be ambiguous.`,
        }), onText: t => parser.feed(t), onRestart: () => {
          candidate = JSON.parse(JSON.stringify(doc)); applied = 0; invalid = false; parser = createParser(event);
        },
      });
      parser.end(); await onCall(r.call);
      cut = !!r.cut || r.stop === 'max_tokens';
      const originalIssues = new Set(assessed.structure.map(i => `${i.section_id}:${i.problem}`));
      const newIssues = structuralIssues(candidate, plannedStructure);
      // A repair must not silently remove existing pages or sections elsewhere in the project.
      const topologyPreserved = (doc.pages || []).every(oldPage => {
        const updated = (candidate.pages || []).find(page => page.slug === oldPage.slug);
        return updated && oldPage.sections.every(section => updated.sections.some(s => s.id === section.id));
      });
      // A repair must not introduce structural damage, even if it fixes another issue.
      if (applied && !invalid && !cut && topologyPreserved && docSize(candidate) <= 400000 &&
          newIssues.every(i => originalIssues.has(`${i.section_id}:${i.problem}`))) {
        const after = await assess(candidate);
        const beforeReview = assessed.unflagged, afterReview = after.unflagged;
        const ranks = { unchecked: 0, missing: 1, partial: 2, integration_required: 2, met: 3, superseded: 3 };
        const requestWorse = beforeReview.checked && (!afterReview.checked || (ranks[afterReview.request_status] ?? 0) < (ranks[beforeReview.request_status] ?? 0));
        const requirementsWorse = beforeReview.checked && beforeReview.requirements.some(old => {
          const updated = afterReview.requirements.find(x => x.id === old.id);
          return (ranks[updated?.status] ?? 0) < (ranks[old.status] ?? 0);
        });
        const beforeSemantic = new Set(beforeReview.issues.filter(i => !assessed.structure.includes(i)).map(i => `${i.section_id}:${i.problem}`));
        const newSemantic = afterReview.issues.filter(i => !after.structure.includes(i)).some(i => !beforeSemantic.has(`${i.section_id}:${i.problem}`));
        if (!requestWorse && !requirementsWorse && !newSemantic) {
          doc = candidate; repaired = true;
          // Truncation, duplicate output and failed operations are observations about the original
          // stream. Clear them only after an actual second review says the request and all planned
          // requirements are met, with no remaining issues. This review does not run the project.
          quality = after.unflagged.status === 'complete' ? after.unflagged : after.report;
        }
      }
    } catch (err) { if (err.call) await onCall(err.call); }
  }
  doc.quality = quality;
  return { doc, quality, repaired };
}
