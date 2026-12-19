import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { pathToFileURL } from 'node:url';

// Run only on the operator's machine. Never deploy an organization admin key with the app.
export async function readAssistantCosts(project, key, now = Date.now(), request = fetch) {
  if (!/^proj_[a-zA-Z0-9_-]+$/.test(project) || !key) throw new Error('Missing project or admin credentials');
  const end = Math.floor(now / 86400000) * 86400;
  const start = end - 29 * 86400;
  const params = new URLSearchParams({ start_time: String(start), end_time: String(end),
    'project_ids[]': project, 'group_by[]': 'project_id', limit: '29' });
  const costs = new Map();
  const pages = new Set();
  for (;;) {
    const response = await request('https://api.openai.com/v1/organization/costs?' + params, {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error('Provider costs unavailable');
    const page = await response.json();
    for (const bucket of page.data) {
      const time = bucket.start_time;
      if (!Number.isInteger(time) || time % 86400 || time < start || time >= end ||
        bucket.end_time !== time + 86400) throw new Error('Unexpected billing period');
      const date = new Date(time * 1000).toISOString().slice(0, 10);
      for (const { amount, project_id } of bucket.results) {
        if (project_id !== project || amount?.currency !== 'usd' || !Number.isFinite(amount.value)) {
          throw new Error('Unexpected cost data');
        }
        costs.set(date, (costs.get(date) ?? 0) + amount.value);
      }
    }
    if (!page.has_more) break;
    if (!page.next_page || pages.has(page.next_page)) throw new Error('Invalid billing page');
    pages.add(page.next_page);
    params.set('page', page.next_page);
  }
  return costs;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [projectId, ...extra] = process.argv.slice(2);
  if (!['planit-hub', 'planitflow-dev'].includes(projectId) || extra.length) {
    throw new Error('Specify planit-hub or planitflow-dev');
  }
  const costs = await readAssistantCosts(process.env.PLANIT_ASSISTANT_OPENAI_PROJECT, process.env.OPENAI_ADMIN_KEY);
  const db = getFirestore(initializeApp({ projectId }));
  try {
    const batch = db.batch();
    for (const [date, usd] of costs) {
      batch.set(db.doc('_internalTaskAssistant/usage-' + date), { billedMicros: Math.round(usd * 1e6) }, { merge: true });
    }
    await batch.commit();
    console.log('Updated daily costs:', costs.size);
  } finally {
    await db.terminate();
  }
}
