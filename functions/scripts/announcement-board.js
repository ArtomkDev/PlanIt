import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { publicIdPattern } from '../src/accountAccess.js';
import { configureAnnouncementBoard } from '../src/ownerAccess.js';

const [projectId, action, publicId, ...extra] = process.argv.slice(2);
if (!['planitflow-dev', 'planit-hub'].includes(projectId) || !['enable', 'disable'].includes(action) || extra.length
  || (action === 'enable' ? !publicIdPattern.test(publicId) : publicId !== undefined)) {
  console.error('Usage: npm run announcements -- <project-id> enable <XXXX-XXXX> | disable');
  process.exitCode = 1;
} else {
  const db = getFirestore(initializeApp({ projectId }));
  try {
    await configureAnnouncementBoard(db, action, publicId);
    console.log(projectId, action, 'OK');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.terminate();
  }
}
