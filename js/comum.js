/* Funções comuns da área do assinante Enyto Club */
(function () {
  const C = window.ENYTO || {};
  const E = window.EnytoApp = {};
  /* com e sem www o navegador guarda logins separados: usa sempre um endereço só */
  if (location.hostname.startsWith('www.')) location.replace(location.href.replace('//www.', '//'));
  E.cfg = C;
  E.demo = !(C.supabaseUrl && C.supabaseKey && window.supabase);
  /* As abas do site dividem o login e esperam uma pela outra. Se o celular congelar uma aba no meio, a outra esperaria para sempre:
     depois de 5 s segue sem esperar, e nas próximas quase não espera. */
  let paciencia = 5000;
  const vez = async (nome, limite, fn) => {
    if (!navigator.locks || !navigator.locks.request) return fn();
    if (limite === 0) return navigator.locks.request(nome, { ifAvailable: true }, l => { if (l) return fn(); throw Object.assign(new Error('ocupado'), { isAcquireTimeout: true }); });
    const c = new AbortController(), t = setTimeout(() => c.abort(), paciencia);
    let entrou = false;
    try { return await navigator.locks.request(nome, { signal: c.signal }, () => { entrou = true; clearTimeout(t); return fn(); }); }
    catch (e) { if (entrou || !c.signal.aborted) throw e; paciencia = 300; return fn(); }
    finally { clearTimeout(t); }
  };
  E.sb = E.demo ? null : window.supabase.createClient(C.supabaseUrl, C.supabaseKey, { auth: { lock: vez } });

  /* ---------- continuar logado ----------
     O login fica no aparelho e uma cópia vai para o cookie do site (servidor.js).
     Se o navegador apagar o que está no aparelho, a cópia entra de novo sozinha. */
  const guarda = navigator.standalone ? '/sessao?app' : '/sessao';   // app instalado no iPhone: login separado do Safari
  const cofre = (method, token) => fetch(guarda, { method, keepalive: true, headers: { 'Content-Type': 'application/json' }, body: token ? JSON.stringify({ token }) : undefined }).catch(() => null);
  let copia = '';
  if (E.sb) E.sb.auth.onAuthStateChange((ev, s) => {
    if (ev === 'SIGNED_OUT') { copia = ''; cofre('DELETE'); }
    else if (s && s.refresh_token !== copia) { copia = s.refresh_token; cofre('POST', copia); }
  });
  const semRede = e => !!e && (e.name === 'AuthRetryableFetchError' || !e.status || e.status >= 500 || e.status === 429) && e.name !== 'AuthSessionMissingError';
  /* 'dentro' = logado, 'fora' = precisa entrar, 'rede' = sem internet agora, o login continua guardado */
  E.sessao = async () => {
    const { data, error } = await E.sb.auth.getSession();
    if (data.session) return 'dentro';
    if (semRede(error)) return 'rede';
    const r = await cofre('GET');
    if (!r) return 'rede';
    const token = r.ok ? ((await r.json().catch(() => ({}))).token || '') : '';
    if (!token) return 'fora';
    const v = await E.sb.auth.refreshSession({ refresh_token: token });
    if (v.data.session) return 'dentro';
    if (semRede(v.error)) return 'rede';
    cofre('DELETE');
    return 'fora';
  };
  E.semRede = semRede;
  /* sair só deste aparelho */
  E.sair = () => E.sb.auth.signOut({ scope: 'local' });

  E.PLANOS = {
    corte: { nome: 'Plano Corte Mensal', valor: 'R$ 120', servico: 'Corte', limite: 4 },
    combo: { nome: 'Plano Combo Mensal', valor: 'R$ 150', servico: 'Corte + barba', limite: 4 }
  };

  const pad = n => String(n).padStart(2, '0');
  E.hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const parse = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const addMeses = (base, n) => {
    const y = base.getFullYear(), m = base.getMonth() + n, dia = base.getDate();
    const ult = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(dia, ult));
  };
  /* ciclo atual a partir da data de adesão: renova no mesmo dia de cada mês */
  E.ciclo = (inicioISO, hoje = new Date()) => {
    const ini = parse(inicioISO);
    let n = (hoje.getFullYear() - ini.getFullYear()) * 12 + (hoje.getMonth() - ini.getMonth());
    if (addMeses(ini, n) > hoje) n--;
    if (n < 0) n = 0;
    return { de: addMeses(ini, n), ate: addMeses(ini, n + 1) };
  };
  E.noCiclo = (usos, c) => usos.filter(u => { if (u.tipo === 'avulso' || u.tipo === 'premio') return false; const d = new Date(u.data); return d >= c.de && d < c.ate; });
  E.fmtData = d => { d = typeof d === 'string' ? (d.length <= 10 ? parse(d) : new Date(d)) : d; return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
  E.fmtHora = s => { const d = new Date(s); return `${E.fmtData(d)} às ${pad(d.getHours())}h${pad(d.getMinutes())}`; };
  E.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  E.wa = msg => 'https://wa.me/' + (C.whatsapp || '') + '?text=' + encodeURIComponent(msg);

  E.diaUtil = (d = new Date()) => d.getDay() >= 1 && d.getDay() <= 5;
  E.HORA = '20h';

  /* ---- dados de demonstração (só quando o Supabase não está configurado) ---- */
  const dias = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  E.demoDB = {
    clientes: [
      { id: 'd1', nome: 'Rafael Souza', telefone: '(11) 95555-0101', plano: 'combo', inicio: iso(dias(12)), ativo: true, email: 'rafael@exemplo.com' },
      { id: 'd2', nome: 'Lucas Andrade', telefone: '(11) 95555-0102', plano: 'corte', inicio: iso(dias(20)), ativo: true, email: 'lucas@exemplo.com' },
      { id: 'd3', nome: 'Diego Martins', telefone: '(11) 95555-0103', plano: 'corte', inicio: iso(dias(3)), ativo: true, email: 'diego@exemplo.com' },
      { id: 'd4', nome: 'Pedro Lima', telefone: '(11) 95555-0104', plano: null, inicio: null, ativo: false, email: 'pedro@exemplo.com' }
    ],
    usos: [
      { id: 0, cliente_id: 'd4', tipo: 'avulso', servico: 'Corte', data: dias(15).toISOString() },
      { id: 1, cliente_id: 'd1', tipo: 'plano', servico: 'Corte + barba', data: dias(9).toISOString() },
      { id: 2, cliente_id: 'd1', tipo: 'plano', servico: 'Corte + barba', data: dias(2).toISOString() },
      { id: 3, cliente_id: 'd2', tipo: 'plano', servico: 'Corte', data: dias(18).toISOString() },
      { id: 4, cliente_id: 'd2', tipo: 'plano', servico: 'Corte', data: dias(11).toISOString() },
      { id: 5, cliente_id: 'd2', tipo: 'plano', servico: 'Corte', data: dias(4).toISOString() }
    ],
    presencas: [
      { id: 1, cliente_id: 'd2', status: 'confirmado', aceito: true, criado_em: new Date(Date.now() - 3 * 36e5).toISOString() },
      { id: 2, cliente_id: 'd4', status: 'confirmado', aceito: false, criado_em: new Date(Date.now() - 2 * 36e5).toISOString() }
    ],
    seq: 6
  };
})();
