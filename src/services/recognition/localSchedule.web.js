export async function readLocalSchedule(sources, signal, setJob, preview, textOnly = false) {
  const response = await fetch(require('./recognition.zip'), { signal });
  if (!response.ok) throw new Error('unavailable');
  const bundle = await response.arrayBuffer();
  signal.throwIfAborted();
  const worker = new Worker('/recognition-worker.js');
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(new Error('unavailable'));
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = abort;
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.draft);
      worker.postMessage({ preview, textOnly, files: sources.map(({ file, photo }) => ({ file, photo })), bundle }, [bundle]);
    });
  } finally {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
