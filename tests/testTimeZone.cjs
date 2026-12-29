function setTestTimeZone(t, zone) {
  const previous = process.env.TZ;
  const localZone = previous ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  t.after(() => {
    // On Windows, deleting TZ alone leaves Node using the last configured zone.
    process.env.TZ = localZone;
    if (previous === undefined) delete process.env.TZ;
  });
  process.env.TZ = zone;
}

module.exports = { setTestTimeZone };
