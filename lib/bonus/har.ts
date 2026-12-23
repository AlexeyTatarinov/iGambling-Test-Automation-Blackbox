/** Turns a recording exported from an ordinary Chrome (DevTools → Network → Export HAR) into the files of npm run recon. */
import { BALANCE_URL } from '../wallet';

export const MAX_BODY = 256 * 1024;
/** Games answer with all sorts of content types, so requests made by scripts are kept unless they are media. */
export const BINARY = /^(image|audio|video|font)\/|javascript|css|wasm/i;
export const SKIP_URL = /\.(js|css|png|jpe?g|gif|webp|svg|woff2?|ttf|mp3|ogg|wav|mp4|ico)(\?|$)/i;
export const PASSWORD = /passw|senha|contrase/i;

interface HarEntry {
  startedDateTime: string;
  time?: number;
  _resourceType?: string;
  request: { method: string; url: string; postData?: { text?: string; params?: { name: string; value?: string }[] } };
  response: { status: number; content?: { mimeType?: string; text?: string; encoding?: string } };
  _webSocketMessages?: { type: string; time: number; opcode?: number; data: string }[];
}

export interface Shot {
  file: string;
  /** When the picture was taken, ms. */
  at: number;
}

export interface Imported {
  network: object[];
  ws: object[];
  wallet: object[];
  marks: object[];
  seconds: number;
  /** The file had a login in it: the original should not be kept. */
  hadLogin: boolean;
  /** Answers of scripts whose text Chrome no longer had when exporting. */
  empty: number;
}

/** Several files of one walkthrough overlap; the copy with more in it wins: Chrome drops old answers when the page changes. */
export function importHar(hars: { log?: { entries?: HarEntry[] } }[], shots: Shot[] = []): Imported {
  const size = (e: HarEntry) => (e.response.content?.text?.length ?? 0) + (e._webSocketMessages?.length ?? 0);
  const unique = new Map<string, HarEntry>();
  for (const e of hars.flatMap((h) => h.log?.entries ?? [])) {
    const key = `${e.startedDateTime} ${e.request.method} ${e.request.url}`;
    const other = unique.get(key);
    if (!other || size(e) > size(other)) unique.set(key, e);
  }
  const entries = [...unique.values()].sort((a, b) => Date.parse(a.startedDateTime) - Date.parse(b.startedDateTime));
  if (!entries.length) throw new Error('В файле нет ни одного запроса: запись была пустой');
  const t0 = Date.parse(entries[0].startedDateTime);
  const ts = (ms: number) => ({ at: new Date(ms).toISOString(), t: +((ms - t0) / 1000).toFixed(2) });
  const out: Imported = { network: [], ws: [], wallet: [], marks: [], seconds: 0, hadLogin: false, empty: 0 };
  let last = t0;
  let lastWallet = '';

  for (const e of entries) {
    const { url, method } = e.request;
    const at = Date.parse(e.startedDateTime) + (e.time && e.time > 0 ? e.time : 0);
    if (e._webSocketMessages) {
      for (const m of e._webSocketMessages) {
        last = Math.max(last, m.time * 1000);
        out.ws.push({ ...ts(m.time * 1000), page: 1, event: m.type === 'send' ? 'sent' : 'received', url, payload: `${m.opcode === 2 ? 'base64:' : ''}${m.data}`.slice(0, MAX_BODY) });
      }
      continue;
    }
    last = Math.max(last, at);
    const c = e.response.content ?? {};
    const type = c.mimeType ?? '';
    if (SKIP_URL.test(url) || url.startsWith('data:') || BINARY.test(type)) continue;
    if (!(['xhr', 'fetch', 'eventsource'].includes(e._resourceType ?? '') || /json/i.test(type))) continue;
    let body = c.text ?? '';
    if (c.encoding === 'base64') {
      const raw = Buffer.from(body, 'base64');
      if (!raw.subarray(0, 2000).includes(0)) body = raw.toString('utf8');
      else body = `base64:${body}`;
    }
    let post = e.request.postData?.text ?? e.request.postData?.params?.map((p) => `${p.name}=${p.value ?? ''}`).join('&');
    if (post && PASSWORD.test(post)) {
      out.hadLogin = true;
      post = '<removed>';
      body = '<removed: login>';
    }
    if (!body && e.response.status === 200 && method !== 'OPTIONS') out.empty++;
    out.network.push({ ...ts(at), page: 1, method, url, status: e.response.status, type, post: post?.slice(0, MAX_BODY), body: body.slice(0, MAX_BODY), truncated: body.length > MAX_BODY });
    if (BALANCE_URL.test(url) && e.response.status === 200 && body && body !== lastWallet) {
      lastWallet = body;
      try {
        out.wallet.push({ ...ts(at), page: 1, wallet: JSON.parse(body) });
      } catch {
        // cut off or not JSON: still in network
      }
    }
  }
  const byTime = (a: any, b: any) => a.t - b.t;
  out.network.sort(byTime);
  out.ws.sort(byTime);
  out.wallet.sort(byTime);
  // The name of a picture is the player's note, its time is when the step was done.
  out.marks = [...shots].sort((a, b) => a.at - b.at).map((s, i) => ({ ...ts(s.at), kind: 'mark', no: i + 1, text: s.file.replace(/\.\w+$/, ''), shots: [`shots/${s.file}`] }));
  out.seconds = Math.round((last - t0) / 1000);
  return out;
}
