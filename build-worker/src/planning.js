// Bound and normalize the product brief before storing it or passing it to another model.
const text = (value, max = 400) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const list = (value, count = 12, max = 400) => Array.isArray(value) ? value.map(x => text(x, max)).filter(Boolean).slice(0, count) : [];
const slug = value => text(value, 80).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function normalizePlan(p) {
  const services = ['website', 'app', 'ai_agent', 'erp', 'clipping', 'brand', 'game', 'audit'];
  const service = services.includes(p.service) ? p.service : 'website';
  const layout = ['app', 'ai_agent', 'erp'].includes(service) ? 'app' : 'site';
  const seen = new Set();
  let sections = (Array.isArray(p.sections) ? p.sections : []).flatMap(s => {
    const id = slug(s?.id);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label: text(s.label || id, 40).replace(/"/g, ''), purpose: text(s.purpose), content_requirements: list(s.content_requirements, 6, 240) }];
  });
  const nav = sections.find(s => s.id === 'nav') || { id: 'nav', label: layout === 'app' ? 'App shell' : 'Navigation' };
  if (layout === 'site') {
    const hero = sections.find(s => s.id === 'hero') || { id: 'hero', label: 'Introduction' };
    const footer = sections.find(s => s.id === 'footer') || { id: 'footer', label: 'Footer' };
    sections = [nav, hero, ...sections.filter(s => !['nav', 'hero', 'footer'].includes(s.id)).slice(0, 7), footer];
  } else sections = [nav, ...sections.filter(s => s.id !== 'nav' && s.id !== 'footer').slice(0, 9)];
  const ids = new Set(sections.map(s => s.id));
  const source = p.brief && typeof p.brief === 'object' ? p.brief : {};
  const requirements = [];
  const requirementIds = new Set();
  for (const r of Array.isArray(source.requirements) ? source.requirements : []) {
    const id = slug(r?.id) || `requirement-${requirements.length + 1}`;
    if (!text(r?.description) || requirementIds.has(id)) continue;
    requirementIds.add(id);
    requirements.push({ id, description: text(r.description), section_ids: list(r.section_ids, 10, 40).filter(id => ids.has(id)), acceptance: text(r.acceptance, 500) });
    if (requirements.length === 16) break;
  }
  const brief = {
    goal: text(source.goal || p.summary, 600), audience: text(source.audience),
    provided_facts: list(source.provided_facts, 16, 400), assumptions: list(source.assumptions, 8, 300),
    requirements,
    workflows: (Array.isArray(source.workflows) ? source.workflows : []).slice(0, 6).map(w => ({
      name: text(w?.name, 100), steps: list(w?.steps, 8, 200),
      implementation: ['preview', 'built_in_contact', 'assistant', 'integration_required'].includes(w?.implementation) ? w.implementation : 'integration_required',
    })).filter(w => w.name),
    integrations: list(source.integrations, 10, 200), open_questions: list(source.open_questions, 6, 300),
  };
  const hex = (v, fallback) => /^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback;
  const palette = p.palette || {};
  return { ...p, service, layout, sections, brief, dir: p.dir === 'rtl' ? 'rtl' : 'ltr',
    palette: { background: hex(palette.background, '#ffffff'), surface: hex(palette.surface, '#f4f5f7'), ink: hex(palette.ink, '#0f172a'), muted: hex(palette.muted, '#475569'), accent: hex(palette.accent, '#0e61ff'), accent_ink: hex(palette.accent_ink, '#ffffff') },
  };
}
