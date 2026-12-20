import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { declineOrbitRequest, pendingOrbitRequests } from '../src/orbitRefunds.js';

const [project, action, id, confirmation, ...extra] = process.argv.slice(2);
if (project !== 'planit-hub' || extra.length || !((action === 'list' && !id)
  || (action === 'decline' && id && confirmation === '--confirm'))) {
  console.error('Usage: npm run orbit:refunds -- planit-hub list | planit-hub decline <txn_id> --confirm');
  process.exitCode = 1;
} else {
  const db = getFirestore(initializeApp({ projectId: project }));
  try {
    if (action === 'list') {
      console.table((await pendingOrbitRequests(db)).map(({ id, reason, renewal, currency, amount, paidAt, requestedAt }) => ({
        id, reason, renewal, currency, minorUnits: amount, payment: new Date(paidAt).toISOString(), request: new Date(requestedAt).toISOString(),
      })));
    } else {
      await declineOrbitRequest(db, id);
      console.log('Request declined in PlanIt. No changes made to the payment or renewal.');
    }
  } finally {
    await db.terminate();
  }
}
