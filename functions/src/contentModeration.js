export async function passesModeration({ apiKey, image, text, fetchImpl = fetch }) {
  const region = process.env.PLANIT_RECOGNITION_REGION || 'global';
  if (!apiKey || !['eu', 'global'].includes(region)) throw new Error('unavailable');
  const base = region === 'eu' ? 'https://eu.api.openai.com/v1/' : 'https://api.openai.com/v1/';
  const input = [];
  if (text) input.push({ type: 'text', text });
  if (image) input.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image } });
  const response = await fetchImpl(base + 'moderations', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'omni-moderation-latest', input }),
  });
  if (!response.ok) throw new Error('unavailable');
  const { results } = await response.json();
  if (!Array.isArray(results) || results.length !== 1 || typeof results[0]?.flagged !== 'boolean') {
    throw new Error('unavailable');
  }
  return results[0].flagged === false;
}
