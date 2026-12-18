/**
 * Brings a proxy to the form http://user:pass@host:port. Also accepts the form
 * providers show in their dashboards: [scheme://]host:port[:user:pass].
 */
export function normalizeProxy(input: string): string {
  const raw = input.trim();
  const m = /^(?:(https?|socks5):\/\/)?([^:/@\s]+):(\d{1,5})(?::([^:\s]+):(\S+))?\/?$/i.exec(raw);
  let url: URL;
  if (m) {
    const [, scheme = 'http', host, port, user, pass] = m;
    const login = user ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
    url = new URL(`${scheme.toLowerCase()}://${login}${host}:${port}`);
  } else {
    url = new URL(raw);
  }
  if (!/^(https?|socks5):$/.test(url.protocol) || !url.hostname) throw new Error('Unsupported proxy');
  if (url.protocol === 'socks5:' && url.username) throw new Error('Chromium does not support a login for SOCKS5');
  return url.href.replace(/\/$/, '');
}
