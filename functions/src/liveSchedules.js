import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getAuth } from 'firebase-admin/auth';
import { readAccountPhoto, readAccountPhotos } from './accountAvatars.js';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getOrCreateAccountAccess } from './accountAccess.js';
import { hasValidSessionTime } from './httpUtils.js';
import { editLiveClass } from './liveClassEdit.js';
import { validEditPermissions } from './livePermissions.cjs';
import { liveHistory, liveRevisionRef, liveUsageRef, logLiveChange, purgeLiveHistory } from './liveScheduleHistory.js';
import { onDocumentDeleted, onDocumentWritten } from 'firebase-functions/v2/firestore';

const codePattern = /^LIVE[A-F0-9]{28}$/;
const trigger = {
  region: 'europe-west1',
  retry: false,
  maxInstances: 10,
};
const sourceRef = (db, uid, id) => db.doc(`users/${uid}/schedules/${id}`);
const shareRef = (db, uid, id) => db.doc(`users/${uid}/liveShares/${id}`);
const lookup = (db, code) => db.doc('_liveCodes/' + code);
const signal = (db, code) => db.doc('live_updates/' + code);
const activeSource = data => data && !data.isDeleted && !data.liveCode && Array.isArray(data.schedule);
const validCode = code => typeof code === 'string' && codePattern.test(code);
const validScheduleId = id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);

// A live schedule shows its owner's current name and photo, and only when the owner chose to show them.
async function readAuthor(db, uid) {
  // The schedule stays readable when the profile cannot be loaded.
  const user = await getAuth().getUser(uid).catch(() => null);
  const name = user?.displayName?.trim();
  if (!name) return undefined;
  const photoURL = await readAccountPhoto(db, uid).catch(() => undefined);
  return { name: name.slice(0, 120), ...(photoURL && { photoURL }) };
}

function revoke(tx, db, ref, code) {
  tx.delete(ref);
  tx.delete(lookup(db, code));
  tx.delete(signal(db, code));
}

function accessPolicy(requireSignIn, requireApproval) {
  return { requireSignIn: requireApproval || requireSignIn, requireApproval };
}

async function changeShare(db, uid, { action, scheduleId, code, allowTasks, showAuthor, requireSignIn, requireApproval }) {
  if (!validScheduleId(scheduleId)) return null;
  const ref = shareRef(db, uid, scheduleId);
  return db.runTransaction(async tx => {
    const existing = (await tx.get(ref)).data();
    if (action === 'stop') {
      if (!existing || existing.code !== code) return null;
      revoke(tx, db, ref, code);
      return { stopped: true };
    }
    const source = (await tx.get(sourceRef(db, uid, scheduleId))).data();
    if (!activeSource(source) || (await tx.get(db.doc('deleted_accounts/' + uid))).exists) return null;
    if (action === 'policy') {
      if (!existing || existing.code !== code || typeof requireApproval !== 'boolean') return null;
      const policy = accessPolicy(requireSignIn !== false, requireApproval);
      logLiveChange({ tx, ref: sourceRef(db, uid, scheduleId), code, actor: 'owner', action });
      tx.update(ref, policy);
      tx.update(lookup(db, code), policy);
      tx.update(signal(db, code), { publicPreview: !policy.requireSignIn, requireApproval });
      return { ...existing, ...policy };
    }
    if (existing) return existing;
    const id = 'LIVE' + randomBytes(14).toString('hex').toUpperCase();
    const share = { code: id, allowTasks: allowTasks === true, showAuthor: showAuthor === true,
      ...accessPolicy(requireSignIn !== false, requireApproval === true), createdAt: Date.now() };
    tx.create(ref, share);
    tx.create(lookup(db, id), { ownerId: uid, scheduleId, allowTasks: share.allowTasks, showAuthor: share.showAuthor,
      requireSignIn: share.requireSignIn, requireApproval: share.requireApproval });
    tx.create(signal(db, id), { version: source.version, ...(!share.requireSignIn && { publicPreview: true }) });
    return share;
  });
}

async function readSource(db, tx, code) {
  const share = (await tx.get(lookup(db, code))).data();
  if (!share) return null;
  const { ownerId, scheduleId } = share;
  const [source, deleted] = await tx.getAll(sourceRef(db, ownerId, scheduleId), db.doc('deleted_accounts/' + ownerId));
  if (deleted.exists || !activeSource(source.data())) return null;
  return { ...share, live: true, source: { ...source.data(), id: scheduleId } };
}

// The follower writes these fields on their subscription; Functions write every other one.
const followerFields = ['tasks', 'links', 'completedOwnerTasks'];
const keptFollowerFields = previous => previous && !previous.isDeleted ? Object.fromEntries(
  followerFields.filter(key => previous[key] !== undefined).map(key => [key, previous[key]])) : {};

const pointerId = (uid, code) => 'live-' + createHash('sha256').update(uid + '/' + code).digest('hex');
const memberRef = (db, share, uid) => {
  const parent = share.live ? shareRef(db, share.ownerId, share.scheduleId) : db.doc(`users/${share.ownerId}/codeShares/${share.id}`);
  return parent.collection('liveMembers').doc(uid);
};

// Membership belongs to the schedule. Only a block outlives the code that created it.
function accessFor(share, member, code, pointer) {
  if (member?.status === 'blocked') return 'blocked';
  if (member?.code === code) {
    if (member.status === 'active' && (!share.live || (pointer?.liveCode === code && !pointer.isDeleted))
      && (!share.requireApproval || member.approved)) return 'active';
    if (member.status === 'pending' || member.status === 'declined') return member.status;
  }
  return share.requireApproval ? 'request' : 'open';
}

async function readLiveSchedule(db, uid, code, tasks, id = 'preview', withAuthor = false) {
  if (!validCode(code)) return null;
  const result = await db.runTransaction(async tx => {
    const share = await readSource(db, tx, code);
    if (!share) return null;
    const author = withAuthor && share.showAuthor ? share.ownerId : null;
    if (!uid) {
      if (share.requireSignIn !== false || share.requireApproval) return null;
      return { info: { id: code, live: true, access: 'signin', requireSignIn: false }, source: share.source, author };
    }
    const owner = share.ownerId === uid;
    const [member, pointer, deleted] = await tx.getAll(memberRef(db, share, uid),
      sourceRef(db, uid, pointerId(uid, code)), db.doc('deleted_accounts/' + uid));
    if (deleted.exists) return null;
    const access = owner ? 'owner' : accessFor(share, member.data(), code, pointer.data());
    const info = { id: code, live: true, access, allowTasks: share.allowTasks, requireApproval: !!share.requireApproval };
    if (!owner && access !== 'active' && (share.requireApproval || access === 'blocked' || share.requireSignIn !== false)) {
      return { info, author: access === 'blocked' ? null : author };
    }
    return { info, source: share.source, author };
  }, { readOnly: true });
  if (result?.author) {
    const author = await readAuthor(db, result.author);
    if (author) result.info.author = author;
  }
  if (!result?.source) return result?.info || null;
  const { projectLiveSchedule } = await import('../lib/scheduleValidation.mjs');
  const scheduleData = projectLiveSchedule(result.source, id, result.info.allowTasks === true && tasks === true);
  return { ...result.info, sourceVersion: result.source.version, scheduleName: scheduleData.name, scheduleData };
}

function removePointer(tx, ref, previous, code) {
  if (previous?.liveCode !== code || previous.isDeleted) return;
  const now = Date.now();
  tx.set(ref, { version: previous.version + 1, lastModified: now, isDeleted: true,
    deletedAt: now, deletionCommittedAt: FieldValue.serverTimestamp() });
}

function sameEditRole(previous, member) {
  return previous.editAccess === member.editAccess && isDeepStrictEqual(previous.editPermissions, member.editPermissions);
}

function grant(tx, ref, previous, share, code, includeTasks, role = {}) {
  if (previous && !previous.isDeleted && previous.includeTasks === includeTasks && sameEditRole(previous, role)
    && previous.sourceVersion === share.source.version) return { id: ref.id, ...previous };
  const pointer = { ...keptFollowerFields(previous), liveCode: code, includeTasks, allowTasks: share.allowTasks,
    ...role,
    sourceVersion: share.source.version, version: (previous?.version || 0) + 1, lastModified: Date.now() };
  tx.set(ref, pointer);
  return { ...pointer, id: ref.id };
}

const decisions = { approve: ['pending'], decline: ['pending'], remove: ['active'],
  block: ['pending', 'active', 'declined'], unblock: ['blocked'] };

const editDecisions = ['grantEdit', 'setEditPermissions', 'denyEdit', 'revokeEdit'];
const classActions = ['addClass', 'updateClass', 'deleteClass'];
const historyActions = ['collaboration', 'createBackup', 'restoreBackup', 'deleteBackup'];
export const isCollaborationAction = action => action === 'requestEdit' || editDecisions.includes(action)
  || classActions.includes(action) || historyActions.includes(action);
const validMemberId = id => typeof id === 'string' && /^[^/]{1,128}$/.test(id) && !['.', '..'].includes(id);
const memberName = name => typeof name === 'string' ? name.trim().slice(0, 100) : '';

// The owner can close a compromised share first, then recover without making a new code.
async function stoppedHistory(db, uid, body, identity) {
  const { scheduleId, action, archiveCode } = body;
  if (!validScheduleId(scheduleId) || action === 'createBackup') return null;
  const ref = sourceRef(db, uid, scheduleId);
  return db.runTransaction(async tx => {
    const [snapshot, active, deleted, security] = await tx.getAll(ref, shareRef(db, uid, scheduleId),
      db.doc('deleted_accounts/' + uid), db.doc('account_security/' + uid));
    if (active.exists || deleted.exists || security.data()?.restrictedUntil > Date.now()
      || (identity && !hasValidSessionTime(identity, security.data()?.minAuthTime))) return null;
    const empty = { archives: [], backups: [], events: [] };
    if (!activeSource(snapshot.data())) return action === 'collaboration' ? empty : null;
    const source = { ...snapshot.data(), id: scheduleId };
    const { docs } = await tx.get(ref.collection('liveHistory').select());
    const archives = docs.filter(doc => validCode(doc.id) && doc.createTime.toMillis() >= snapshot.createTime.toMillis())
      .map(doc => ({ code: doc.id, at: doc.createTime.toMillis() })).sort((a, b) => b.at - a.at);
    const code = archiveCode ?? (action === 'collaboration' && archives[0]?.code);
    if (!code && action === 'collaboration') return empty;
    if (!archives.some(item => item.code === code)) return null;
    const result = await liveHistory({ tx, ref, source, code, actor: 'owner', owner: true, body });
    return action === 'collaboration' ? { ...result, archives, archiveCode: code } : result;
  });
}

async function collaborate(db, uid, body, identity) {
  const { action, code } = body;
  const deciding = editDecisions.includes(action);
  const target = deciding ? body.memberId : uid;
  if (!validMemberId(target)) return null;
  return db.runTransaction(async tx => {
    const share = await readSource(db, tx, code);
    if (!share || !Number.isSafeInteger(share.source.version) || share.source.version < 1) return null;
    const { ownerId, scheduleId, source } = share;
    const owner = uid === ownerId;
    if ((deciding && (!owner || target === ownerId)) || (owner && !deciding && !historyActions.includes(action))) return null;
    const ref = sourceRef(db, ownerId, scheduleId);
    const member = memberRef(db, share, target);
    const subscription = sourceRef(db, target, pointerId(target, code));
    const [config, ownerSecurity, record, pointer, deleted, security] = await tx.getAll(
      shareRef(db, ownerId, scheduleId), db.doc('account_security/' + ownerId),
      ...(target === ownerId ? [] : [member, subscription, db.doc('deleted_accounts/' + target), db.doc('account_security/' + target)]),
    );
    const now = Date.now();
    const session = (owner ? ownerSecurity : security).data();
    if (config.data()?.code !== code || deleted?.exists || session?.restrictedUntil > now
      || (identity && !hasValidSessionTime(identity, session?.minAuthTime))) return null;
    if (owner && !deciding) return liveHistory({ tx, ref, source, code, actor: 'owner', owner, body });

    const state = record.data();
    const previous = pointer.data();
    if (state?.uid !== target || !state.publicId || accessFor(share, state, code, previous) !== 'active'
      || !sameEditRole(previous, state)) return null;
    const actor = owner ? 'owner' : state.publicId;
    if (deciding || action === 'requestEdit') {
      if (deciding && state.revision !== body.revision) throw new Error('stale_version');
      const granting = action === 'grantEdit' || action === 'setEditPermissions';
      if ((granting && security.data()?.restrictedUntil > now)
        || (action === 'grantEdit' && (state.editAccess === 'editor' || body.editPermissions !== undefined))
        || (action === 'setEditPermissions' && !validEditPermissions(body.editPermissions))
        || (action === 'denyEdit' && state.editAccess !== 'requested')
        || (action === 'revokeEdit' && state.editAccess !== 'editor')
        || (action === 'requestEdit' && state.editAccess)) return null;
      const changing = granting && state.editAccess === 'editor';
      let notificationId;
      if (deciding) {
        clearRequest(tx, db, ownerId, state);
        if (!changing) {
          const decision = granting ? 'approved' : action === 'denyEdit' ? 'declined' : 'revoked';
          createAccessNotification(tx, db, share, target, { code, edit: true, decision });
        }
      } else {
        const usage = liveUsageRef(ref, code, actor);
        if ((await tx.get(usage)).data()?.editRequestedAt > now - 3600000) throw new Error('limit_reached');
        tx.set(usage, { editRequestedAt: now }, { merge: true });
        notificationId = createAccessNotification(tx, db, share, ownerId, {
          code, edit: true, displayName: state.displayName || '', publicId: actor, ...(state.photoURL && { photoURL: state.photoURL }),
        });
      }
      const role = {
        editAccess: action === 'requestEdit' ? 'requested' : granting ? 'editor' : FieldValue.delete(),
        editPermissions: action === 'setEditPermissions' ? body.editPermissions : FieldValue.delete(),
      };
      tx.update(member, { ...role, revision: randomBytes(12).toString('hex'), notificationId: notificationId || FieldValue.delete() });
      tx.update(subscription, { ...role, version: previous.version + 1, lastModified: now });
      logLiveChange({ tx, ref, code, actor, action: granting && !changing ? 'grantEdit' : action,
        ...(deciding && { target: state.publicId }) });
      return { updated: true };
    }

    if (state.editAccess !== 'editor' || ownerSecurity.data()?.restrictedUntil > now) return null;
    const context = { tx, ref, source, code, actor, owner, member: state, body };
    if (historyActions.includes(action)) return liveHistory(context);
    return editLiveClass({ ...context, includeTasks: share.allowTasks === true && previous.includeTasks === true });
  });
}

async function readCopy(db, tx, code) {
  const snapshot = await tx.get(db.doc('shared_schedules/' + code));
  const data = snapshot.data();
  if (!data?.publicProjection || !data.isActive || data.expiresAt.toMillis() <= Date.now()
    || (await tx.get(db.doc('deleted_accounts/' + data.ownerId))).exists) return null;
  return { ...data, id: code, generation: snapshot.createTime };
}

function changeCopyPolicy(tx, db, share, body) {
  if (typeof body.requireSignIn !== 'boolean' || typeof body.requireApproval !== 'boolean') return null;
  const policy = accessPolicy(body.requireSignIn, body.requireApproval);
  const { id, scheduleName, scheduleData, expiresAt, isActive, author } = share;
  tx.update(db.doc('shared_schedules/' + id), policy);
  tx.set(db.doc('public_shared_schedules/' + id), {
    id, expiresAt, isActive, ...(policy.requireSignIn ? policy : { scheduleName, scheduleData, ...(author && { author }) }),
  });
  return policy;
}

function previewCopy(share, uid, member) {
  const access = uid === share.ownerId ? 'owner' : accessFor(share, member, share.id);
  const info = { id: share.id, access, expiresAt: share.expiresAt.toMillis(), isActive: true,
    requireSignIn: !!share.requireSignIn, requireApproval: !!share.requireApproval,
    ...(share.author && access !== 'blocked' && { author: share.author }) };
  if (access === 'blocked' || (share.requireApproval && !['active', 'owner'].includes(access))) return info;
  return { ...info, scheduleName: share.scheduleName, scheduleData: share.scheduleData };
}

function clearRequest(tx, db, ownerId, member) {
  if (member?.notificationId) tx.delete(db.doc(`users/${ownerId}/notifications/${member.notificationId}`));
}

async function refreshProfiles(db, records, retry = true) {
  const members = records.filter(record => {
    const member = record.data();
    return member?.uid === record.id && ['pending', 'active'].includes(member.status) && member.code;
  });
  if (!members.length) return;
  const uids = [...new Set(members.map(record => record.id))];
  const [{ users }, photos] = await Promise.all([
    getAuth().getUsers(uids.map(uid => ({ uid }))), readAccountPhotos(db, uids),
  ]);
  const names = new Map(users.map(user => [user.uid, memberName(user.displayName)]));
  const changed = await Promise.all(members.map(async record => {
    const member = record.data();
    const displayName = names.get(member.uid);
    const photoURL = photos.get(member.uid);
    if (displayName === undefined || (displayName === member.displayName && photoURL === member.photoURL)) return;

    const parent = record.ref.parent.parent;
    const owner = parent.parent.parent;
    const live = parent.parent.id === 'liveShares';
    const share = live ? parent : db.doc('shared_schedules/' + member.code);
    const notification = member.notificationId && owner.collection('notifications').doc(member.notificationId);
    return db.runTransaction(async tx => {
      const [current, source, request] = await tx.getAll(record.ref, share, ...(notification ? [notification] : []));
      if (current.get('code') !== member.code || current.get('publicId') !== member.publicId) return;
      const config = source.data();
      if (live) {
        if (config?.code !== member.code) return;
      } else if (!config?.isActive || config.ownerId !== owner.id || config.expiresAt.toMillis() <= Date.now()
        || !source.createTime.isEqual(member.generation)) return;
      if (!record.updateTime.isEqual(current.updateTime)) return current;
      const fields = { displayName, photoURL: photoURL || FieldValue.delete() };
      tx.update(record.ref, fields);
      if (request?.exists && request.get('code') === member.code && request.get('publicId') === member.publicId) {
        tx.update(notification, fields);
      }
    });
  }));
  // An approval or another profile update may have won the race during the Auth lookup.
  if (retry && changed.some(Boolean)) await refreshProfiles(db, changed.filter(Boolean), false);
}

async function refreshShareMembers(db, uid, code, live, memberIds) {
  if (!Array.isArray(memberIds) || !memberIds.length || memberIds.length > 50 || !memberIds.every(validMemberId)) return null;
  const share = await db.runTransaction(async tx => live ? readSource(db, tx, code) : readCopy(db, tx, code), { readOnly: true });
  if (share?.ownerId !== uid) return null;
  const records = await db.getAll(...[...new Set(memberIds)].map(id => memberRef(db, share, id)));
  await refreshProfiles(db, records.filter(record => record.get('code') === code
    && (live || share.generation.isEqual(record.get('generation')))));
  return { updated: true };
}

async function refreshAccountMemberships(db, uid) {
  const members = db.collectionGroup('liveMembers').where('uid', '==', uid).limit(50);
  let cursor;
  while (true) {
    const page = await (cursor ? members.startAfter(cursor) : members).get();
    await refreshProfiles(db, page.docs);
    if (page.size < 50) return { updated: true };
    cursor = page.docs.at(-1);
  }
}

export const updateMemberPhoto = onDocumentWritten({
  ...trigger, document: 'account_profiles/{uid}', retry: true,
}, async ({ data, params }) => {
  if (!data.after.exists || data.before.get('photoURL') === data.after.get('photoURL')) return;
  await refreshAccountMemberships(data.after.ref.firestore, params.uid);
});

function createAccessNotification(tx, db, share, recipient, fields) {
  const notification = db.collection(`users/${recipient}/notifications`).doc();
  const expires = Math.min(Date.now() + 90 * 86400000, share.expiresAt?.toMillis() ?? Infinity);
  tx.create(notification, {
    type: 'schedule_access', ...fields,
    ...((fields.edit || fields.decision !== 'declined') && { scheduleName: share.live ? share.source.name || '' : share.scheduleName }),
    createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(expires), readAt: null,
  });
  return notification.id;
}

export async function liveOperation(db, uid, body, { name = '', identity } = {}) {
  const { action, code } = body;
  if (action === 'preview' && !uid) return readLiveSchedule(db, null, code, false, 'preview', true);
  if (!uid || typeof action !== 'string') return null;
  if (action === 'syncProfile') return refreshAccountMemberships(db, uid);
  const live = validCode(code);
  if (action === 'publish' || action === 'stop' || (live && action === 'policy')) return changeShare(db, uid, body);
  if (code === undefined && historyActions.includes(action)) return stoppedHistory(db, uid, body, identity);
  if (!live && (typeof code !== 'string' || !/^[A-Z0-9]{26,32}$/.test(code))) return null;
  if (action === 'refreshMembers') return refreshShareMembers(db, uid, code, live, body.memberIds);
  if (live && action === 'read') return readLiveSchedule(db, uid, code, body.includeTasks, 'preview', true);
  if (live && isCollaborationAction(action)) return collaborate(db, uid, body, identity);
  const moderating = Object.hasOwn(decisions, action);
  if (!moderating && !(live ? ['follow', 'unfollow'] : ['request', 'read', 'policy']).includes(action)) return null;
  const target = moderating ? body.memberId : uid;
  if (!validMemberId(target)) return null;
  const joining = ['follow', 'request'].includes(action);
  const [profile, photoURL] = joining
    ? await Promise.all([getOrCreateAccountAccess(db, uid), readAccountPhoto(db, uid)]) : [null];
  const ref = live ? sourceRef(db, target, pointerId(target, code)) : null;
  return db.runTransaction(async tx => {
    const share = live ? await readSource(db, tx, code) : await readCopy(db, tx, code);
    if (!share) return null;
    if (action === 'policy') return share.ownerId === uid ? changeCopyPolicy(tx, db, share, body) : null;
    if ((action !== 'read' && share.ownerId === target) || (moderating && share.ownerId !== uid)) return null;
    const member = memberRef(db, share, target);
    const [record, deleted, snapshot] = await tx.getAll(member, db.doc('deleted_accounts/' + target), ...(live ? [ref] : []));
    const previous = snapshot?.data();
    const state = live || share.generation.isEqual(record.data()?.generation) ? record.data() : undefined;
    if (deleted.exists || (previous && previous.liveCode !== code && !previous.isDeleted)) return null;
    if (action === 'read') return previewCopy(share, uid, state);
    if (moderating) {
      if (!decisions[action].includes(state?.status) || state.revision !== body.revision
        || (state.status !== 'blocked' && state.code !== code)) return null;
      clearRequest(tx, db, share.ownerId, state);
      if (live) {
        logLiveChange({ tx, ref: sourceRef(db, uid, share.scheduleId), code, actor: 'owner', action, target: state.publicId });
      }
      if (state.status === 'pending') {
        createAccessNotification(tx, db, share, target, { code, decision: action === 'approve' ? 'approved' : 'declined' });
      }
      const update = { revision: randomBytes(12).toString('hex'), notificationId: FieldValue.delete(), comment: FieldValue.delete() };
      if (action === 'approve') {
        if (live) grant(tx, ref, previous, share, code, state.includeTasks);
        tx.update(member, { ...update, status: 'active', approved: true });
      } else {
        if (live) removePointer(tx, ref, previous, code);
        if (action === 'block' || action === 'decline') {
          tx.update(member, { ...update, status: action === 'block' ? 'blocked' : 'declined',
            ...(action === 'block' && { code: FieldValue.delete(), editAccess: FieldValue.delete(), editPermissions: FieldValue.delete() }) });
        } else tx.delete(member);
      }
      return { updated: true };
    }
    if (state?.status === 'blocked') return null;
    if (action === 'unfollow') {
      removePointer(tx, ref, previous, code);
      if (state?.code === code) {
        if (state.status === 'active' && state.editAccess) {
          logLiveChange({ tx, ref: sourceRef(db, share.ownerId, share.scheduleId), code, actor: state.publicId, action });
        }
        clearRequest(tx, db, share.ownerId, state);
        tx.delete(member);
      }
      return { id: ref.id, isDeleted: true };
    }
    const includeTasks = live && share.allowTasks && body.includeTasks === true;
    const access = accessFor(share, state, code, previous);
    const pending = share.requireApproval && access !== 'active';
    const role = {};
    if (live && access === 'active' && state.editAccess && sameEditRole(previous, state)) {
      role.editAccess = state.editAccess;
      if (state.editAccess === 'editor' && state.editPermissions !== undefined) role.editPermissions = state.editPermissions;
    }
    if (!live && !pending) return { access };
    if (pending && access === 'pending' && state.notificationId) return { access: 'pending' };
    if (pending && body.comment !== undefined && (typeof body.comment !== 'string' || body.comment.length > 300)) return null;
    const status = pending ? 'pending' : 'active';
    if (pending || state?.code !== code || state.status !== status || state.includeTasks !== includeTasks
      || (live && !sameEditRole(state, role))) {
      const next = { uid, code, displayName: memberName(name),
        publicId: profile.publicId, ...(photoURL && { photoURL }), status, includeTasks, revision: randomBytes(12).toString('hex'),
        ...(live ? {} : { generation: share.generation }) };
      if (role.editAccess !== 'requested') clearRequest(tx, db, share.ownerId, state);
      if (pending) {
        const comment = body.comment?.trim();
        if (live) removePointer(tx, ref, previous, code);
        const notificationId = createAccessNotification(tx, db, share, share.ownerId, {
          code, displayName: next.displayName, publicId: next.publicId, ...(photoURL && { photoURL }), ...(comment && { comment }),
        });
        tx.set(member, { ...next, notificationId, ...(comment && { comment }) });
        return { access: 'pending' };
      }
      tx.set(member, { ...next, approved: access === 'active' && state.approved === true, ...role,
        ...(role.editAccess === 'requested' && state.notificationId && { notificationId: state.notificationId }) });
    }
    return grant(tx, ref, previous, share, code, includeTasks, role);
  });
}

export const removeCopyMembers = onDocumentDeleted({
  ...trigger, document: 'shared_schedules/{code}',
}, async ({ data }) => {
  const db = data.ref.firestore;
  const members = db.collection(`users/${data.data().ownerId}/codeShares/${data.id}/liveMembers`).where('generation', '==', data.createTime);
  while (true) {
    const page = await members.limit(100).get();
    if (page.empty) return;
    const batch = db.batch();
    for (const doc of page.docs) {
      clearRequest(batch, db, data.data().ownerId, doc.data());
      batch.delete(doc.ref, { lastUpdateTime: doc.updateTime });
    }
    await batch.commit();
  }
});

export async function resolveLiveReference(db, uid, item) {
  if (!item?.liveCode || item.isDeleted) return item;
  const shared = await readLiveSchedule(db, uid, item.liveCode, item.includeTasks, item.id);
  if (shared?.access !== 'active') return null;
  const { scheduleData } = shared;
  // An owner's task is done only when this follower checked it.
  const done = new Map((item.completedOwnerTasks || []).map(entry => [entry?.id, entry]));
  const ownerTasks = scheduleData.tasks?.map(({ completedAt: _at, completedDeadline: _deadline, ...task }) => {
    const completion = done.get(task.id);
    return { ...task, completed: !!completion,
      ...(completion?.completedAt && { completedAt: completion.completedAt }),
      ...(completion?.completedDeadline && { completedDeadline: completion.completedDeadline }) };
  });
  const schedule = { ...scheduleData, ...item };
  if (ownerTasks || item.tasks) schedule.tasks = [...(ownerTasks || []), ...(item.tasks || [])];
  if (scheduleData.links || item.links) schedule.links = [...(scheduleData.links || []), ...(item.links || [])];
  return schedule;
}

function classLists(schedule) {
  const lists = new Map();
  schedule.schedule.forEach((day, i) => {
    for (const [key, lessons] of Object.entries(day)) lists.set(i + '/' + key, lessons);
  });
  for (const day of schedule.dateLessons || []) lists.set(day.date, day.lessons.filter(Boolean));
  return lists;
}

async function ownerClassChanges(before, after) {
  if (!activeSource(before)) return;
  const { projectLiveSchedule } = await import('../lib/scheduleValidation.mjs');
  const previous = classLists(projectLiveSchedule(before, 'preview', false));
  const current = classLists(projectLiveSchedule(after, 'preview', false));
  const counts = { added: 0, changed: 0, removed: 0 };
  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    const remaining = [...(previous.get(key) || [])];
    let added = 0;
    for (const lesson of current.get(key) || []) {
      const index = remaining.findIndex(item => isDeepStrictEqual(item, lesson));
      if (index < 0) added++;
      else remaining.splice(index, 1);
    }
    const changed = Math.min(remaining.length, added);
    counts.added += added - changed;
    counts.removed += remaining.length - changed;
    counts.changed += changed;
  }
  if (counts.added || counts.removed || counts.changed) return counts;
}

export const updateLiveSchedule = onDocumentWritten({
  ...trigger, retry: true, document: 'users/{userId}/schedules/{scheduleId}',
}, async event => {
  const { userId, scheduleId } = event.params;
  const after = event.data.after.data();
  const db = getFirestore();
  if (after?.liveCode || event.data.before.data()?.liveCode) {
    // A full account reset tombstones subscriptions directly, outside the unfollow operation.
    if (!after?.liveCode || !after.isDeleted) return;
    await db.runTransaction(async tx => {
      const share = (await tx.get(lookup(db, after.liveCode))).data();
      if (!share) return;
      const member = memberRef(db, { ...share, live: true }, userId);
      const [current, record] = await tx.getAll(sourceRef(db, userId, scheduleId), member);
      const state = record.data();
      if (current.data()?.isDeleted && state?.code === after.liveCode && state.status === 'active') {
        clearRequest(tx, db, share.ownerId, state);
        tx.delete(member);
      }
    });
    return;
  }
  const ref = shareRef(db, userId, scheduleId);
  const schedule = sourceRef(db, userId, scheduleId);
  await db.runTransaction(async tx => {
    const config = await tx.get(ref);
    if (!config.exists || config.createTime.toMillis() > Date.parse(event.time)) return;
    const { code } = config.data();
    const current = (await tx.get(schedule)).data();
    if (!activeSource(after) || !activeSource(current)) return revoke(tx, db, ref, code);
    const version = after.version;
    if (!(await tx.get(liveRevisionRef(schedule, code, version))).exists) {
      let counts;
      try {
        counts = await ownerClassChanges(event.data.before.data(), after);
      } catch (error) {
        // An invalid older schedule must not prevent a valid correction reaching followers.
        if (error.message !== 'invalid_shared_schedule') throw error;
      }
      logLiveChange({ tx, ref: schedule, code, actor: 'owner', action: 'ownerUpdate',
        version, counts, revision: true, at: event.data.after.updateTime.toMillis() });
    }
    tx.update(signal(db, code), { version: current.version });
  });
  if (!event.data.after.exists) await purgeLiveHistory(db, schedule, Timestamp.fromMillis(Date.parse(event.time)));
});

export const notifyLiveFollowers = onDocumentWritten({
  ...trigger, document: 'live_updates/{code}', timeoutSeconds: 300,
}, async event => {
  if (!event.data.before.exists) return;
  const { code } = event.params;
  const db = getFirestore();
  if (!event.data.after.exists) {
    // A replacement code can create a new membership while revocation is being delivered.
    const members = db.collectionGroup('liveMembers').where('code', '==', code);
    while (true) {
      const batch = await members.limit(50).get();
      if (batch.empty) break;
      await Promise.all(batch.docs.map(doc => db.runTransaction(async tx => {
        const member = (await tx.get(doc.ref)).data();
        if (member?.code === code) {
          clearRequest(tx, db, doc.ref.parent.parent.parent.parent.id, member);
          tx.delete(doc.ref);
        }
      })));
    }
  }
  const pointers = db.collectionGroup('schedules').where('liveCode', '==', code);
  let cursor;
  while (true) {
    const page = await (cursor ? pointers.startAfter(cursor) : pointers).limit(50).get();
    if (page.empty) return;
    const version = (await signal(db, code).get()).data()?.version;
    await Promise.all(page.docs.map(snapshot => db.runTransaction(async tx => {
      const previous = (await tx.get(snapshot.ref)).data();
      if (previous?.liveCode !== code || previous.isDeleted) return;
      if (event.data.after.data?.()?.requireApproval && !event.data.before.data?.()?.requireApproval) {
        const share = (await tx.get(lookup(db, code))).data();
        if (share?.requireApproval) {
          const member = memberRef(db, { ...share, live: true }, snapshot.ref.parent.parent.id);
          const state = (await tx.get(member)).data();
          if (state?.code === code && !state.approved) {
            if (state.status === 'active') {
              clearRequest(tx, db, share.ownerId, state);
              tx.delete(member);
            }
            return removePointer(tx, snapshot.ref, previous, code);
          }
        }
      }
      if (!version) removePointer(tx, snapshot.ref, previous, code);
      else if (previous.sourceVersion < version) {
        tx.update(snapshot.ref, { sourceVersion: version, version: previous.version + 1, lastModified: Date.now() });
      }
    })));
    cursor = page.docs.at(-1);
  }
});
