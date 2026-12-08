export const getClientIp = (request) => {
  const forwarded = request.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const parts = forwarded.split(',').map((entry) => entry.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  if (Array.isArray(request.ips) && request.ips.length > 0) {
    return request.ips[request.ips.length - 1];
  }
  return request.ip || 'unknown';
};
