// Council: calls to the local server.
// Author: Vugar Safarzada
import { t, errorText } from './i18n.js';

export async function api(method, url, body) {
  let response;
  try {
    response = await fetch(`/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(t('err.offline'));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(errorText(data.error));
  return data;
}

/** Uploads raw bytes. XMLHttpRequest is used because fetch cannot report upload progress. */
export function upload(url, file, onProgress = () => {}) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise((resolve, reject) => {
    xhr.open('POST', `/api${url}?name=${encodeURIComponent(file.name || 'image.png')}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* handled below */ }
      if (xhr.status === 200) resolve(data);
      else reject(new Error(errorText(data.error ?? { code: 'upload' })));
    };
    xhr.onerror = () => reject(new Error(t('err.upload')));
    xhr.onabort = () => reject(new Error('aborted'));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

export const fileUrl = (topicId, file, { download = false } = {}) =>
  `/files/${topicId}/${file.file}?name=${encodeURIComponent(file.name)}${download ? '&download' : ''}`;
