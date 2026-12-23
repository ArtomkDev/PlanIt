import React, { useRef } from 'react';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { WebView } from '@expo/dom-webview';
import { MAX_BYTES, MAX_FILES } from '../../../functions/src/scheduleRecognition/contract.cjs';
import { encodeSource } from '../scheduleRecognitionService';

// Keep the flags inline so Metro can drop both dependencies before collecting assets.
const reader = __DEV__ || process.env.EXPO_PUBLIC_SCHEDULE_RECOGNITION === 'true'
  || process.env.EXPO_PUBLIC_SCHEDULE_RECOGNITION === 'local'
  || process.env.EXPO_PUBLIC_TASK_ASSISTANT === 'true'
  ? { worker: require('./workerSource.generated').default, archive: require('./recognition.zip') }
  : null;

// No navigation, network or Expo module access. Only the packaged worker runs code.
// Document bytes are chunked to stay below native message size limits.
const policy = "default-src 'none'; worker-src blob:; script-src 'wasm-unsafe-eval' blob:; connect-src blob:";
const source = { uri: 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">') };
const initialize = `
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(reader?.worker)}],
    { type: 'text/javascript' })));
  const files = [];
  let parts = [];
  let bundle;
  const send = data => window.ReactNativeWebView.postMessage(JSON.stringify(data));
  worker.onerror = () => send({ error: 'unavailable' });
  worker.onmessage = event => send(event.data);
  window.appendBytes = encoded => { parts.push(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))); };
  window.finishFile = photo => {
    const file = new Blob(parts);
    parts = [];
    if (photo === null) bundle = file;
    else files.push({ file, photo });
  };
  window.scan = async (preview, textOnly) => {
    const bytes = await bundle.arrayBuffer();
    bundle = null;
    worker.postMessage({ files, bundle: bytes, preview, textOnly }, [bytes]);
  };
  send({ ready: true });
`;

export function LocalReader({ job }) {
  const view = useRef(null);
  const started = useRef(false);
  const stop = () => job.reject(new Error('unavailable'));
  const inject = async code => {
    if (!view.current || job.signal.aborted) throw new Error('unavailable');
    await view.current.injectJavaScript(code + ';true;');
  };
  const transfer = async (data, photo) => {
    if (!data || /[^a-zA-Z0-9+/=]/.test(data)) throw new Error('invalid');
    for (let i = 0; i < data.length; i += 262144) {
      await inject("window.appendBytes('" + data.slice(i, i + 262144) + "')");
    }
    await inject('window.finishFile(' + photo + ')');
  };
  const start = async () => {
    if (started.current) return;
    started.current = true;
    const asset = await Asset.fromModule(reader.archive).downloadAsync();
    await transfer(await FileSystem.readAsStringAsync(asset.localUri, { encoding: FileSystem.EncodingType.Base64 }), null);
    let total = 0;
    for (const item of job.sources) {
      const data = await encodeSource(item);
      total += data.length;
      if (total > MAX_BYTES * 4 / 3 + 8) throw new Error('size');
      await transfer(data, !!item.photo);
    }
    await inject('window.scan(' + JSON.stringify(job.preview) + ',' + Boolean(job.textOnly) + ')');
  };
  const receive = ({ nativeEvent }) => {
    try {
      const data = JSON.parse(nativeEvent.data);
      if (data.ready) start().catch(job.reject);
      else if (data.draft) job.resolve(data.draft);
      else job.reject(new Error(data.error));
    } catch { stop(); }
  };
  return <WebView ref={view} source={source} injectedJavaScript={initialize} useExpoModulesBridge={false}
    containerStyle={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} pointerEvents="none"
    onMessage={receive} onContentProcessDidTerminate={stop} onRenderProcessGone={stop} />;
}

export async function readLocalSchedule(sources, signal, setJob, preview = null, textOnly = false) {
  if (!sources.length || sources.length > MAX_FILES) throw new Error('size');
  if (!reader || signal.aborted) throw new Error('unavailable');
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(new Error('unavailable'));
      signal.addEventListener('abort', abort, { once: true });
      setJob({ sources, signal, resolve, reject, preview, textOnly });
    });
  } finally {
    signal.removeEventListener('abort', abort);
    setJob(null);
  }
}
