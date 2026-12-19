import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { manageRecognitionAccess } from '../src/accountAccess.js';

const [projectId, id, action, ...extra] = process.argv.slice(2);
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId ?? '') || !id || !action || extra.length) {
  console.error('Usage: npm run recognition:access -- <project-id> <XXXX-XXXX> <status|grant|revoke>');
  process.exitCode = 1;
} else {
  const db = getFirestore(initializeApp({ projectId }));
  const publicId = id.toUpperCase();
  try {
    const unlimited = await manageRecognitionAccess(db, publicId, action);
    console.log(projectId, publicId, unlimited ? 'unlimited' : 'standard');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.terminate();
  }
}
