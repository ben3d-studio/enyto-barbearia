/* Avisos da fila no celular, com o site fechado. Usado por cliente.html e admin.html.
   Precisa do supabase/notificacoes.sql e de "Ligar avisos" no painel; sem isso, nada aparece para o cliente. */
(function () {
  const E = window.EnytoApp, V = E.avisos = {}, QUER = 'enyto-avisos';
  const ua = navigator.userAgent, iphone = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const embutido = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|; wv\)/.test(ua);   // navegador de dentro de outro app
  const app = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const falta = e => !!e && ['PGRST202', '42883'].includes(e.code);
  const rpc = async (nome, dados) => { const r = await E.sb.rpc(nome, dados); if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code }); return r.data; };
  const pode = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const quer = v => { try { return v === undefined ? localStorage.getItem(QUER) === '1' : v ? localStorage.setItem(QUER, '1') : localStorage.removeItem(QUER); } catch (e) { return false; } };
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  let chave = null, box = null, ligado = false, erro = '', ocupado = false;

  /* ---------- cliente ---------- */
  async function inscrever() {
    await navigator.serviceWorker.register('/sw.js');
    const reg = await navigator.serviceWorker.ready;
    let s = await reg.pushManager.getSubscription();
    if (s && s.options.applicationServerKey && b64(s.options.applicationServerKey) !== chave) { await s.unsubscribe(); s = null; }
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(chave) });
    const j = s.toJSON();
    await rpc('avisos_salvar', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    quer(true); ligado = true;
  }
  async function desligar() {
    quer(false); ligado = false;
    if (E.demo || !pode) return;
    const reg = await navigator.serviceWorker.getRegistration('/'), s = reg && await reg.pushManager.getSubscription();
    if (!s) return;
    await rpc('avisos_tirar', { p_endpoint: s.endpoint }).catch(() => {});   // mesmo sem internet, o celular para de receber
    await s.unsubscribe();
  }
  function pintar() {
    if (!box) return;
    const linha = (t, p, b = '') => `<div><div class="txt"><h3>${t}</h3><p class="mute">${p}</p></div>${b}</div>`;
    const T = 'Avisar quando a fila andar';
    let h = '';
    if (chave) {
      if (embutido) h = linha(T, `Este navegador, de dentro do Instagram ou de outro app, não recebe avisos. Abra o site no ${iphone ? 'Safari' : 'Chrome'} e ligue por lá.`);
      else if (iphone && !app) h = linha(T, 'No iPhone, instale primeiro. Depois abra pelo ícone novo, entre na sua área e ligue os avisos.', '<button class="btn" type="button" data-instalar-ja>Instalar no celular</button>'); else if (!pode) h = linha(T, 'Este navegador não recebe avisos. Deixe esta tela aberta para acompanhar a sua vez.');
      else if (!E.demo && Notification.permission === 'denied') h = linha('Avisos bloqueados', `As notificações deste site estão bloqueadas. ${iphone ? 'No iPhone, abra Ajustes, Notificações, Enyto e permita.' : 'Nas configurações do navegador, permita as notificações deste site e volte aqui.'}`);
      else if (ligado) h = linha('Avisos ligados ✓', 'Este celular avisa quando a fila andar, quando você for o próximo e quando chegar a sua vez.', '<button class="btn ghost sm" type="button" data-avisos="0">Desligar avisos</button>');
      else h = linha(T, 'Mesmo com o site fechado, você recebe quantas pessoas faltam, quando é o próximo e quando chega a sua vez.', `<button class="btn" type="button" data-avisos="1" ${ocupado ? 'disabled' : ''}>${ocupado ? 'Ligando…' : 'Ligar avisos'}</button>`);
    }
    if (erro) h += `<p class="msg err" role="alert">${E.esc(erro)}</p>`;
    box.classList.toggle('hide', !h);
    if (box.dataset.h !== h) { box.innerHTML = h; box.dataset.h = h; }
  }
  async function mudar(liga) {
    erro = '';
    if (!liga) { await desligar().catch(() => {}); return pintar(); }
    if (E.demo) { ligado = true; return pintar(); }
    /* o iPhone só pergunta se o pedido vier direto do toque: nada de await antes desta linha */
    const resposta = Notification.requestPermission();
    ocupado = true; pintar();
    try { if (await resposta === 'granted') await inscrever(); }
    catch (e) { erro = 'Não deu para ligar os avisos agora. Confira a internet e tente de novo.'; console.warn(e); }
    ocupado = false; pintar();
  }
  /* chamado depois que o cliente entra na área dele */
  V.cliente = async el => {
    if (!box) { box = el; el.addEventListener('click', e => { const b = e.target.closest('[data-avisos]'); if (b) mudar(b.dataset.avisos === '1'); }); }
    if (E.demo) chave = 'demo';
    else {
      chave = await rpc('avisos_chave').catch(() => null);
      /* renova a inscrição a cada visita: o celular às vezes troca de endereço sozinho */
      if (chave && pode && quer() && Notification.permission === 'granted') await inscrever().catch(e => { ligado = false; console.warn(e); });
      else ligado = false;
    }
    pintar();
  };
  /* saiu da conta: este celular para de receber os avisos dela */
  const sair = E.sair;
  E.sair = async () => { await Promise.race([desligar().catch(() => {}), new Promise(ok => setTimeout(ok, 3000))]); return sair(); };

  /* ---------- painel do barbeiro ---------- */
  /* null = o banco ainda não tem o notificacoes.sql */
  let demo = false;
  V.painel = async () => {
    if (E.demo) return { ligado: demo, clientes: demo ? 2 : 0 };
    try { return await rpc('avisos_painel'); } catch (e) { if (falta(e)) return null; throw e; }
  };
  V.ligar = async liga => {
    if (E.demo) { demo = liga; return; }
    let k = {};
    if (liga) {   // o banco só usa este par se ainda não tiver um
      const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
      k = { p_publica: b64(await crypto.subtle.exportKey('raw', par.publicKey)), p_privada: (await crypto.subtle.exportKey('jwk', par.privateKey)).d };
    }
    await rpc('avisos_ligar', { p_ligado: liga, ...k });
  };
})();
