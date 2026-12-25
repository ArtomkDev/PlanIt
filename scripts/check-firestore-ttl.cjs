const path = require('node:path');
const { FIREBASE_PRODUCTION_PROJECT_ID, FIREBASE_DEVELOPMENT_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');
const { fieldOverrides } = require('../firestore.indexes.json');

async function checkPolicies(project, getField) {
  const policies = fieldOverrides.filter(field => field.ttl === true);
  if (!policies.length) throw new Error('No Firestore TTL policies configured.');
  const problems = [];
  for (const { collectionGroup, fieldPath } of policies) {
    const name = `projects/${project}/databases/(default)/collectionGroups/${collectionGroup}/fields/${fieldPath}`;
    const field = await getField(name);
    const state = field.ttlConfig?.state;
    if (state !== 'ACTIVE') problems.push(`${collectionGroup}.${fieldPath}: ${state || 'missing'}`);
  }
  if (problems.length) throw new Error(`${project} has inactive TTL policies:\n${problems.join('\n')}`);
  return policies.length;
}

async function main() {
  const [environment] = process.argv.slice(2);
  if (process.argv.length !== 3 || !['dev', 'prod'].includes(environment)) {
    throw new Error('Use npm run check:firestore-ttl -- dev or npm run check:firestore-ttl -- prod.');
  }
  const project = environment === 'dev' ? FIREBASE_DEVELOPMENT_PROJECT_ID : FIREBASE_PRODUCTION_PROJECT_ID;
  const paths = process.env.PATH.split(path.delimiter).map(directory => path.dirname(directory));
  const cli = name => require(require.resolve('firebase-tools/lib/' + name, { paths }));
  const account = cli('auth').getProjectDefaultAccount(path.resolve(__dirname, '..'));
  await cli('requireAuth').requireAuth({ ...account, project, nonInteractive: true });
  const { FirestoreApi } = cli('firestore/api');
  const { apiClient } = new FirestoreApi();
  const count = await checkPolicies(project, async name => (await apiClient.get('/' + name)).body);
  console.log(`${project} has ${count} active Firestore TTL policies.`);
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { checkPolicies };
