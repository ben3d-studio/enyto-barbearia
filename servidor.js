/* Guarda o login num cookie do próprio site (HttpOnly, 400 dias).
   O Safari do iPhone apaga o que a página salva sozinha depois de 7 dias sem visita; este cookie fica. */
const NOME = '__Secure-enyto';
const cookie = (valor, dura) => `${NOME}=${valor}; Path=/sessao; Max-Age=${dura}; HttpOnly; Secure; SameSite=Strict`;
const resposta = (corpo, status = 200, extra = {}) => new Response(corpo && JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== '/sessao') return env.ASSETS.fetch(req);
    // só a própria página pode usar
    const origem = req.headers.get('Origin'), site = req.headers.get('Sec-Fetch-Site');
    if ((origem && origem !== url.origin) || (site && site !== 'same-origin')) return resposta({ erro: 'origem' }, 403);
    if (req.method === 'GET') {
      const m = (req.headers.get('Cookie') || '').match(new RegExp(`(?:^|; )${NOME}=([\\w.-]+)`));
      return resposta({ token: m ? m[1] : null });
    }
    if (!origem) return resposta({ erro: 'origem' }, 403);
    if (req.method === 'POST') {
      const { token } = await req.json().catch(() => ({}));
      if (typeof token !== 'string' || !/^[\w.-]{8,2000}$/.test(token)) return resposta({ erro: 'token' }, 400);
      return resposta(null, 204, { 'Set-Cookie': cookie(token, 34560000) });
    }
    if (req.method === 'DELETE') return resposta(null, 204, { 'Set-Cookie': cookie('', 0) });
    return resposta({ erro: 'metodo' }, 405);
  }
};
