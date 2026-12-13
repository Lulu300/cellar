// Génère ROADMAP.md (pour les agents) et la page HTML de suivi, en lecture seule, depuis tasks.mjs
// et status.json, à côté de ce fichier.
// Usage : node docs/roadmap/build.mjs [--check | --show <tâche|phase|sujet>]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { meta, states, versions, phases, tasks, decisions } from './tasks.mjs';
import { loadAudit } from './audit.mjs';

// status.mjs importe ce fichier pour tout régénérer, avec ses propres arguments.
if (import.meta.main === undefined) throw new Error('Utilisez la version de Node indiquée dans .nvmrc.');
const args = import.meta.main ? process.argv.slice(2) : [];
const [mode, query] = args;
const check = mode === '--check' && args.length === 1;
const show = mode === '--show' && args.length === 2 && query.trim() !== '';
if (args.length && !check && !show) {
	console.error('Usage : node docs/roadmap/build.mjs [--check | --show <tâche|phase|sujet>]');
	process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const status = JSON.parse(readFileSync(join(here, 'status.json'), 'utf8'));

// Contrôles de cohérence
const ids = new Set(tasks.map((t) => t.id));
for (const p of phases) if (!versions.some((v) => v.id === p.version)) throw new Error(`${p.id} : version ${p.version} inconnue`);
for (const t of tasks) {
	for (const d of t.deps) if (!ids.has(d)) throw new Error(`${t.id} dépend de ${d}, inconnu`);
	if (!phases.some((p) => p.id === t.phase)) throw new Error(`${t.id} : phase ${t.phase} inconnue`);
	// for…of voit aussi les trous d'un tableau (une virgule en trop), que some() sauterait.
	for (const field of ['where', 'todo', 'src'])
		for (const x of t[field]) if (typeof x !== 'string' || !x.trim()) throw new Error(`${t.id} : élément vide dans ${field}`);
}
const phaseIndex = Object.fromEntries(phases.map((p, i) => [p.id, i]));
for (const t of tasks)
	for (const d of t.deps) {
		const dep = tasks.find((x) => x.id === d);
		if (phaseIndex[dep.phase] > phaseIndex[t.phase]) console.warn(`attention : ${t.id} (${t.phase}) dépend de ${d} (${dep.phase}), phase ultérieure`);
	}

const stateOf = (id) => status[id]?.state || 'todo';

// Markdown
const sevLabel = { critique: 'critique', majeur: 'majeur', mineur: 'mineur', evolution: 'évolution' };
const stateLabel = Object.fromEntries(states.map((s) => [s.key, s.label]));

function select(text) {
	const normalize = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	const term = normalize(text.trim());
	const matches = (s) => normalize(s).includes(term);
	const phase = phases.find((p) => normalize(p.id) === term);
	const task = tasks.find((t) => normalize(t.id) === term);
	const refs = (s) => s.match(/\b(?:P\d+[a-z]?|[A-Z]+-\d+)\b/g) ?? [];
	const topics = decisions.filter((d) => matches(d.topic));
	const selected = tasks.filter((t) => {
		if (task) return t === task;
		if (phase) return t.phase === phase.id;
		return [t.title, ...t.src, ...t.where].some(matches)
			|| matches(phases[phaseIndex[t.phase]].title)
			|| topics.some((d) => refs(d.topic).includes(t.id));
	});
	// Un identifiant vise ses références exactes (P1 ne doit pas ramener P10).
	const id = task?.id ?? phase?.id;
	const found = decisions.filter((d) => id
		? refs(d.topic + ' ' + d.choice).includes(id)
		: topics.includes(d) || matches(d.choice));
	if (!selected.length && !found.length) {
		console.error(`Aucune tâche ni décision trouvée pour « ${text} ».`);
		process.exit(1);
	}

	const related = new Set(selected.flatMap((t) => [t.id, t.phase, ...t.deps]));
	const sources = selected.flatMap((t) => [...t.src, phases[phaseIndex[t.phase]].goal]);
	const choices = decisions.filter((d) => d.global || found.includes(d)
		|| sources.some((s) => s.includes(d.topic))
		|| refs(d.topic).some((ref) => related.has(ref)));
	return { selected, choices };
}

const { selected, choices } = query ? select(query) : { selected: tasks, choices: decisions };
const L = [];
L.push(`# Feuille de route ${meta.project}`);
L.push('');
L.push(`Revue du code du ${meta.date}, commit \`${meta.baseCommit}\`. Ce fichier est la version pour les agents : une entrée par tâche, avec assez de contexte pour rédiger un ticket ou la traiter.`);
L.push('');
L.push(`- Statuts : \`status.json\`, repris sous chaque tâche. Pour en changer un : \`node docs/roadmap/status.mjs <ID> <${states.map((s) => s.key).join('|')}> [note]\`, qui régénère aussi ce fichier.`);
L.push('- Page de suivi, en lecture seule : `node docs/roadmap/build.mjs`, puis ouvrez `docs/roadmap/roadmap.html` (non versionnée).');
L.push('- Rapports détaillés, avec `fichier:ligne` et scénarios : `docs/roadmap/reviews/` (les références `review-N-*.md#X` des tâches y renvoient).');
L.push('- Les numéros de ligne datent de l’audit : revérifiez-les avant de modifier le code.');
L.push('- Consignes de travail et de validation : [AGENTS.md](../../AGENTS.md).');
L.push('');
L.push('## Décisions prises');
L.push('');
if (query) L.push('Sélection indicative. Toutes les décisions de ROADMAP.md restent applicables.', '');
for (const d of choices) L.push(`- **${d.topic}** : ${d.choice}`);
L.push('');
if (!query) {
	L.push('## Vue d’ensemble');
	L.push('');
	L.push('| Version | Phase | Objectif | Tâches | Faites |');
	L.push('|---|---|---|---|---|');
	for (const p of phases) {
		const phaseIds = tasks.filter((t) => t.phase === p.id).map((t) => t.id);
		L.push(`| ${p.version} | ${p.id} · ${p.title} | ${p.goal} | ${phaseIds.join(', ')} | ${phaseIds.filter((id) => stateOf(id) === 'done').length} / ${phaseIds.length} |`);
	}
	L.push('');
}
for (const p of phases) {
	const entries = selected.filter((t) => t.phase === p.id);
	if (query && !entries.length) continue;
	L.push(`## ${p.id} · ${p.title} (${p.version})`);
	L.push('');
	L.push(p.goal);
	L.push('');
	for (const t of entries) {
		L.push(`### ${t.id} · ${t.title}`);
		L.push('');
		L.push(`Sévérité **${sevLabel[t.sev]}** · effort **${t.size}**` + (t.deps.length ? ` · dépend de ${t.deps.join(', ')}` : '') + ` · statut **${stateLabel[stateOf(t.id)]}**`);
		L.push('');
		if (show && t.deps.length) {
			for (const id of t.deps) {
				const dep = tasks.find((x) => x.id === id);
				L.push(`- ${id} · ${dep.title} (${dep.phase}, ${stateLabel[stateOf(id)]})`);
			}
			L.push('');
		}
		const rec = status[t.id];
		// < échappé : GitHub lirait « /api/<table> » comme une balise.
		if (rec?.note) L.push(`**Suivi** (${rec.updatedAt.slice(0, 10)}) : ${rec.note.replace(/</g, '&lt;')}`, '');
		L.push(`**Problème** : ${t.why}`);
		L.push('');
		L.push(`**Fichiers** : ${t.where.map((w) => '`' + w + '`').join(', ')}`);
		L.push('');
		L.push('**À faire**');
		L.push('');
		for (const x of t.todo) L.push(`- ${x}`);
		L.push('');
		L.push(`**Critère d’acceptation** : ${t.done}`);
		L.push('');
		L.push(`**Sources** : ${t.src.join(', ')}`);
		L.push('');
	}
}
const file = join(here, 'ROADMAP.md');
const markdown = L.join('\n');
if (show) {
	process.stdout.write(markdown);
} else if (check) {
	if (!existsSync(file) || readFileSync(file, 'utf8') !== markdown) {
		console.error('docs/roadmap/ROADMAP.md manque ou diffère du rendu. Relancez node docs/roadmap/build.mjs.');
		process.exitCode = 1;
	}
} else {
	writeTracker();
	writeFileSync(file, markdown);
	console.log(`${tasks.length} tâches, ${phases.length} phases`);
}

function writeTracker() {
	const auditDir = join(here, 'reviews', 'audit-pre-1.0');
	const audit = existsSync(auditDir) ? loadAudit(auditDir) : null;

	// L'état d'une tâche Tn de l'audit suit celui des tâches qui la citent dans `src` (« T3 de l’audit »), et celui
	// d'un constat celui des tâches qui le citent (« audit-pre-1.0/axe-6-pages.md#m1, m5–m7 ») : fait quand elles le
	// sont toutes, en cours dès que l'une a commencé. Un constat « déjà fait (BUG-14, …) » suit la tâche nommée.
	// Sa note reste celle de status.json.
	const citedStates = {};
	const cite = (ref, state) => (citedStates[ref] ??= []).push(state);
	for (const t of tasks)
		for (const s of t.src) {
			const auditTask = s.match(/^(T\d+) de l’audit/)?.[1];
			if (auditTask) cite(auditTask, stateOf(t.id));
			const [, axis, refs] = s.match(/^audit-pre-1\.0\/axe-([1-7])-[^#]*#(.*)$/) || [];
			if (!axis) continue;
			for (const part of refs.split(';')) {
				const doneBy = part.match(/déjà faits? \(([A-Z]+-\d+)/)?.[1];
				// « R3-m12 » ou « UI-08/Reste-3 » désignent une ligne de revue, pas un constat, et une parenthèse
				// peut renvoyer au constat d'un autre axe (« même correction que a6 m18 »).
				for (const [, letter, from, to] of part.replace(/\([^)]*\)/g, '').matchAll(/(?<![\w\/-])([CMm])(\d+)(?:–[CMm]?(\d+))?(?![\w-])/g))
					for (let n = +from; n <= +(to || from); n++) cite(`A${axis}-${letter}${n}`, stateOf(doneBy || t.id));
			}
		}
	const knownRefs = new Set(audit ? [...audit.axes.flatMap((a) => a.findings.map((f) => f.key)), ...audit.synthese.tasks.map((t) => t.id)] : []);
	const pageStatus = { ...status };
	for (const [ref, list] of Object.entries(citedStates)) {
		if (audit && !knownRefs.has(ref)) console.warn(`attention : ${ref} cité dans tasks.mjs mais absent de l’audit`);
		const state = list.every((s) => s === 'done') ? 'done' : list.some((s) => s === 'doing' || s === 'done') ? 'doing' : list.includes('blocked') ? 'blocked' : 'todo';
		pageStatus[`audit-${ref}`] = { ...status[`audit-${ref}`], state };
	}

	// HTML, avec l'onglet de l'audit d'avant 1.0 quand ses fichiers sont là
	const html = readFileSync(join(here, 'template.html'), 'utf8').replace(
		'/*__DATA__*/null',
		() => JSON.stringify({ meta, states, versions, phases, tasks, decisions, audit, status: pageStatus }).replace(/</g, '\\u003c')
	);
	writeFileSync(join(here, 'roadmap.html'), html);
}
