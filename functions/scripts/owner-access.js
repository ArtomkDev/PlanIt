import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { publicIdPattern } from '../src/accountAccess.js';
import { configureOwner } from '../src/ownerAccess.js';

const [projectId, publicId, action, proof, ...extra] = process.argv.slice(2);
if (!['planitflow-dev', 'planit-hub'].includes(projectId) || !publicIdPattern.test(publicId)
  || !['prepare', 'activate', 'disable'].includes(action) || extra.length
  || (action === 'disable' ? proof !== undefined : !proof)) {
  console.error('Usage: npm run owner:access -- <project-id> <XXXX-XXXX> prepare <uid> | activate <fingerprint> | disable');
  process.exitCode = 1;
} else {
  const db = getFirestore(initializeApp({ projectId }));
  try {
    await configureOwner(db, publicId, action, proof);
    console.log(projectId, action, 'OK');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.terminate();
  }
}
