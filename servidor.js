/* Guarda o login num cookie do próprio site (HttpOnly, 400 dias).
   O Safari do iPhone apaga o que a página salva sozinha depois de 7 dias sem visita; este cookie fica. */
/* O app instalado no iPhone usa um cookie só dele: se dividisse o login com o Safari, um derrubaria o outro. */
const cookie = (nome, valor, dura) => `${nome}=${valor}; Path=/sessao; Max-Age=${dura}; HttpOnly; Secure; SameSite=Strict`;
const resposta = (corpo, status = 200, extra = {}) => new Response(corpo && JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

/* ---------- avisos da fila no celular ----------
   O banco (supabase/notificacoes.sql) manda { publica, privada, avisos: [{ id, endpoint, p256dh, auth, titulo, texto, forte }] }.
   Aqui cada aviso é embaralhado para o celular certo (RFC 8291) e entregue ao Google, Apple, Mozilla ou Microsoft. */
const ENTREGA = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com)$/;
const txt = s => new TextEncoder().encode(s);
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const junta = (...l) => { const r = new Uint8Array(l.reduce((n, b) => n + b.length, 0)); let i = 0; for (const b of l) { r.set(b, i); i += b.length; } return r; };
const deriva = async (salt, segredo, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', segredo, 'HKDF', false, ['deriveBits']), n * 8));

async function embaralha(a, corpo) {
  const cel = bytes(a.p256dh), EC = { name: 'ECDH', namedCurve: 'P-256' };
  const par = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const meu = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey));
  const comum = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', cel, EC, false, []) }, par.privateKey, 256));
  const segredo = await deriva(bytes(a.auth), comum, junta(txt('WebPush: info\0'), cel, meu), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const chave = await crypto.subtle.importKey('raw', await deriva(salt, segredo, txt('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await deriva(salt, segredo, txt('Content-Encoding: nonce\0'), 12);
  const fechado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, junta(txt(corpo), Uint8Array.of(2))));
  return junta(salt, Uint8Array.of(0, 0, 16, 0, meu.length), meu, fechado);
}

/* assinatura da barbearia, uma por serviço de entrega. Vale 12 h e é reaproveitada: a Apple pede para não renovar toda hora */
const assinadas = new Map();
async function assina(k, origem) {
  const agora = Math.floor(Date.now() / 1000), q = k.publica + origem, tem = assinadas.get(q);
  if (tem && tem.ate - agora > 3600) return tem.t;
  const p = bytes(k.publica), ate = agora + 43200;
  const chave = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64(p.slice(1, 33)), y: b64(p.slice(33)), d: k.privada }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const corpo = b64(txt('{"typ":"JWT","alg":"ES256"}')) + '.' + b64(txt(JSON.stringify({ aud: origem, exp: ate, sub: 'https://barbeariadoenyto.com.br' })));
  const t = corpo + '.' + b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, chave, txt(corpo)));
  if (assinadas.size > 20) assinadas.clear();
  assinadas.set(q, { t, ate });
  return t;
}

async function entrega(k, a) {
  const u = new URL(a.endpoint);
  if (u.protocol !== 'https:' || u.port || !ENTREGA.test(u.hostname)) return 410;   // endereço que não é de serviço de avisos
  /* web_push: 8030 faz o iPhone novo mostrar o aviso direto, sem depender do sw.js */
  const corpo = JSON.stringify({ web_push: 8030, notification: { title: String(a.titulo).slice(0, 80), body: String(a.texto || '').slice(0, 160), navigate: 'https://barbeariadoenyto.com.br/cliente', lang: 'pt-BR', tag: 'fila', ...(a.forte ? { vibrate: [300, 150, 300, 150, 600], requireInteraction: true } : {}) } });
  const r = await fetch(u, { method: 'POST', redirect: 'manual', body: await embaralha(a, corpo), headers: {
    Authorization: `vapid t=${await assina(k, u.origin)}, k=${k.publica}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    TTL: a.forte ? '1800' : '900', Urgency: 'high', Topic: 'fila' } });   // Topic: celular sem internet recebe só o último
  if (!r.ok) console.log('aviso', u.hostname, r.status, (await r.text()).slice(0, 200));
  return r.status;
}

async function avisar(req) {
  if (req.method !== 'POST' || req.headers.get('Origin')) return resposta({ erro: 'metodo' }, 405);   // só o banco chama, nunca uma página
  const k = await req.json().catch(() => null);
  if (!k || !/^[\w-]{87}$/.test(k.publica) || !/^[\w-]{43}$/.test(k.privada) || !Array.isArray(k.avisos)) return resposta({ erro: 'dados' }, 400);
  const l = k.avisos.slice(0, 40), st = await Promise.all(l.map(a => entrega(k, a).catch(e => { console.log('aviso', String(e)); return 0; })));
  return resposta({ mortos: l.filter((a, i) => st[i] === 404 || st[i] === 410).map(a => a.id), entregues: st.filter(s => s >= 200 && s < 300).length });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/avisar') return avisar(req);
    if (url.pathname !== '/sessao') return env.ASSETS.fetch(req);
    // só a própria página pode usar
    const origem = req.headers.get('Origin'), site = req.headers.get('Sec-Fetch-Site');
    if ((origem && origem !== url.origin) || (site && site !== 'same-origin')) return resposta({ erro: 'origem' }, 403);
    const NOME = url.searchParams.has('app') ? '__Secure-enyto-app' : '__Secure-enyto';
    if (req.method === 'GET') {
      const m = (req.headers.get('Cookie') || '').match(new RegExp(`(?:^|; )${NOME}=([\\w.-]+)`));
      return resposta({ token: m ? m[1] : null });
    }
    if (!origem) return resposta({ erro: 'origem' }, 403);
    if (req.method === 'POST') {
      const { token } = await req.json().catch(() => ({}));
      if (typeof token !== 'string' || !/^[\w.-]{8,2000}$/.test(token)) return resposta({ erro: 'token' }, 400);
      return resposta(null, 204, { 'Set-Cookie': cookie(NOME, token, 34560000) });
    }
    if (req.method === 'DELETE') return resposta(null, 204, { 'Set-Cookie': cookie(NOME, '', 0) });
    return resposta({ erro: 'metodo' }, 405);
  }
};
