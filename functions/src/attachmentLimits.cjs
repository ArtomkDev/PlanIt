const MIB = 1024 * 1024;
const MAX_ATTACHMENT_SIZE_BYTES = 20 * MIB;
const MAX_ATTACHMENTS_PER_ENTITY = 10;
const getAttachmentStorageLimit = isPremium => (isPremium ? 500 : 20) * MIB;

module.exports = { MAX_ATTACHMENT_SIZE_BYTES, MAX_ATTACHMENTS_PER_ENTITY, getAttachmentStorageLimit };
