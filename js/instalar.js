/* Instalar o site no celular, como app.
   Os botões ficam no HTML escondidos, dentro de um elemento com data-instalar, e só aparecem no celular, fora do app já instalado.
   O sw.js serve só para os avisos da fila (js/avisos.js) e não guarda página nenhuma, de propósito: assim o app sempre abre a versão atual do site. */
(function () {
  /* instala sempre pelo endereço sem www, o mesmo do comum.js: senão o app abre num endereço e a área do cliente em outro, com a barra do navegador */
  if (location.hostname.startsWith('www.')) return location.replace(location.href.replace('//www.', '//'));
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const embutido = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|; wv\)/.test(ua);   // navegador de dentro de outro app: não instala
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const painel = document.documentElement.dataset.app === 'painel';
  const CHAVE = 'enyto-app-' + (painel ? 'painel' : 'cliente');
  const guarda = { ler: () => { try { return localStorage.getItem(CHAVE); } catch { return null; } }, por: v => { try { v ? localStorage.setItem(CHAVE, v) : localStorage.removeItem(CHAVE); } catch { /* navegação privada */ } } };

  if (app) return dentroDoApp();
  if (!ios && !android) return;

  document.head.insertAdjacentHTML('beforeend', `<style>
.inst{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;background:var(--inset);border:1px solid var(--lv);border-radius:18px;padding:14px 16px;margin:0 0 20px}
.painel .inst{margin:0}
.inst span{flex:1 1 190px}
#comoInstalar{color:var(--ink);background:none;border:0;padding:0;margin:0;width:100%;height:100%;max-width:none;max-height:none;overflow:auto}
#comoInstalar::backdrop{background:rgba(0,0,0,.72)}
#comoInstalar .cx-i{background:var(--card);border:1px solid var(--lv);border-radius:24px;padding:16px;width:min(440px,calc(100% - 24px));margin:12px auto 76px}
#comoInstalar .topo-i{display:flex;align-items:center;justify-content:space-between;gap:12px}
#comoInstalar .x-i{flex:none;width:44px;height:44px;margin:-6px -6px -6px 0;border:0;border-radius:50%;background:var(--inset);color:var(--ink);display:grid;place-items:center;cursor:pointer}
#comoInstalar .cx-i.alto{margin-top:96px}
#comoInstalar h2{font-size:20px;font-weight:800;line-height:1.15}
#comoInstalar ol{list-style:none;margin:14px 0 0;padding:0;display:grid;gap:12px;counter-reset:p}
#comoInstalar li{counter-increment:p;display:grid;grid-template-columns:28px minmax(0,1fr);gap:0 12px;align-items:start}
#comoInstalar li::before{content:counter(p);margin-top:4px;width:28px;height:28px;border-radius:50%;background:var(--g);color:var(--on);display:grid;place-items:center;font:800 15px Montserrat,sans-serif}
#comoInstalar .tecla{display:inline-flex;align-items:center;gap:8px;min-height:36px;margin:0 2px;padding:4px 12px;vertical-align:middle;border-radius:12px;background:var(--inset);border:1px solid var(--borda);font-weight:600}
#comoInstalar small{display:block;color:var(--mute);font-size:14px;line-height:1.4;margin-top:3px}
#comoInstalar li>span{line-height:36px}
#comoInstalar p{margin:12px 0 0;line-height:1.4;color:var(--mute);font-size:14px}
#comoInstalar svg{width:22px;height:22px;flex:none}
#comoInstalar .tecla svg{color:var(--g)}
#comoInstalar .bts{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
#comoInstalar .bts:empty{display:none}
.seta-i{position:fixed;z-index:1;display:flex;align-items:center;gap:8px;background:var(--g);color:var(--on);border-radius:999px;padding:10px 16px;font:800 15px Montserrat,sans-serif;animation:seta-i 1s ease-in-out infinite alternate;pointer-events:none}
.seta-i.canto{right:12px;bottom:calc(14px + env(safe-area-inset-bottom))}
.seta-i.meio{left:0;right:0;width:max-content;margin-inline:auto;bottom:calc(14px + env(safe-area-inset-bottom))}
.seta-i.topo{right:60px;top:16px}
.seta-i.topo svg{transform:rotate(180deg)}
@keyframes seta-i{to{transform:translateY(8px)}}
@media(prefers-reduced-motion:reduce){.seta-i{animation:none}}
@media(orientation:landscape){.seta-i:not(.topo){display:none}}
</style>`);

  let pedido = null, janela = null;
  const caixas = () => document.querySelectorAll('[data-instalar]');
  /* "Agora não" esconde só o aviso que tem esse botão; os outros botões do site continuam */
  const mostrar = () => { const v = guarda.ler(); caixas().forEach(e => { e.hidden = v === 'instalado' || (v === 'depois' && !!e.querySelector('[data-instalar-nao]')); }); };

  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    pedido = e;
    if (guarda.ler() === 'instalado') guarda.por(null);   // foi desinstalado: pode oferecer de novo
    mostrar();
    oferecer();
  });
  addEventListener('appinstalled', () => { guarda.por('instalado'); pedido = null; mostrar(); });

  /* ---------- passo a passo ----------
     A Apple não deixa nenhum site instalar sozinho nem abrir essa tela por botão: no iPhone, o máximo é mostrar o caminho.
     O caminho muda com o navegador e com o Safari: a partir do 26, o Compartilhar fica dentro dos três pontinhos, embaixo, à direita. */
  const ic = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const PONTOS = ic('<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></g>');
  const PONTOS_EM_PE = ic('<g fill="currentColor" stroke="none"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></g>');
  const ENVIAR = ic('<path d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2"/>');
  const MAIS = ic('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/>');
  const FECHAR = ic('<path d="M6 6l12 12M18 6L6 18"/>');
  const SETA = ic('<path d="M12 4v16M5 13l7 7 7-7"/>');
  const tecla = (icone, nome) => `<b class="tecla">${icone}${nome}</b>`;
  const passo = (texto, obs) => `<li><span>${texto}${obs ? `<small>${obs}</small>` : ''}</span></li>`;
  const ADICIONAR = [
    passo(`Toque em ${tecla(MAIS, 'Adicionar à Tela de Início')}`, 'Não apareceu? Role a lista ou toque em <b>Ver Mais</b>.'),
    passo(`Toque em ${tecla('', 'Adicionar')}`, 'Se aparecer <b>Abrir como App da Web</b>, deixe ligado.')
  ];

  function guia() {
    const denovo = passo('Lá, toque de novo em <b>Instalar no celular</b>.');
    if (embutido) return {
      titulo: `Abra no ${ios ? 'Safari' : 'Chrome'} para instalar`,
      passos: ios
        ? [passo('Toque em <b>Copiar o link</b>, aqui embaixo.'), passo('Abra o <b>Safari</b> e cole o link.'), denovo]
        : [passo('Toque em <b>Abrir no Chrome</b>, aqui embaixo.', 'Se não abrir, copie o link e cole no Chrome.'), denovo]
    };
    if (!ios) return { passos: [passo(`Toque no menu ${tecla(PONTOS_EM_PE, '')} do navegador`, 'Em alguns celulares são três risquinhos.'), passo(`Toque em ${tecla(MAIS, 'Adicionar à tela inicial')}`, 'Ou em <b>Instalar app</b>.'), passo(`Confirme em ${tecla('', 'Instalar')}`)] };
    const compartilhar = obs => passo(`Toque em ${tecla(ENVIAR, 'Compartilhar')}`, obs);
    const versao = +(ua.match(/Version\/(\d+)/) || [])[1];
    if (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA/.test(ua) || !versao) return { passos: [compartilhar('Fica junto do endereço do site ou dentro do menu do navegador.'), ...ADICIONAR] };
    if (!/iPhone|iPod/.test(ua)) return { seta: 'topo', passos: [compartilhar('Só o desenho, no alto da tela, à direita.'), ...ADICIONAR] };
    if (versao >= 26) return { seta: 'canto', passos: [passo(`Toque nos três pontinhos ${tecla(PONTOS, '')}`, 'Embaixo, à direita. Sumiram? Toque no endereço do site.'), compartilhar(), ...ADICIONAR] };
    return { seta: 'meio', passos: [compartilhar('Só o desenho, embaixo, no meio. Sumiu? Role a página um pouco para cima.'), ...ADICIONAR] };
  }

  function ensinar() {
    if (!janela) {
      const g = guia(), link = location.origin + location.pathname;
      janela = document.createElement('dialog');
      janela.id = 'comoInstalar';
      janela.setAttribute('aria-labelledby', 'tInstalar');
      janela.innerHTML = `<div class="cx-i ${g.seta === 'topo' ? 'alto' : ''}"><div class="topo-i"><h2 id="tInstalar">${g.titulo || `Instalar ${painel ? 'o painel' : 'a Enyto'} no celular`}</h2><button class="x-i" type="button" data-fechar aria-label="Fechar">${FECHAR}</button></div>
        <div id="agoraInstalar" class="bts"></div>
        <ol>${g.passos.join('')}</ol>
        ${embutido ? '' : '<p>Depois, abra pelo ícone novo. Na primeira vez, pode pedir e-mail e senha.</p>'}
        <div class="bts">${embutido && android ? `<a class="btn" href="intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end">Abrir no Chrome</a>` : ''}${embutido ? `<button class="btn ${android ? 'ghost' : ''}" type="button" data-copiar>Copiar o link</button>` : ''}</div></div>
        ${g.seta ? `<div class="seta-i ${g.seta}" aria-hidden="true">Comece aqui ${SETA}</div>` : ''}`;
      janela.addEventListener('click', async e => {
        if (e.target === janela || e.target.closest('[data-fechar]')) return janela.close();
        const b = e.target.closest('[data-copiar]');
        if (!b) return;
        try { await navigator.clipboard.writeText(link); b.textContent = 'Link copiado'; }
        catch { b.replaceWith(Object.assign(document.createElement('b'), { textContent: link })); }
      });
      if (!janela.showModal) {   // iPhone antigo não tem janela de diálogo: a mesma caixa, por cima da página
        janela.style.cssText = 'position:fixed;top:0;left:0;z-index:99;background:rgba(0,0,0,.86)';
        janela.showModal = () => { janela.open = true; janela.style.display = 'block'; };
        janela.close = () => { janela.open = false; janela.style.display = 'none'; };
      }
      document.body.append(janela);
    }
    janela.showModal();
  }
  /* o Chrome só libera a instalação direta depois de uns segundos de uso: se o passo a passo já estiver aberto, ele ganha o botão */
  const oferecer = () => { if (janela) janela.querySelector('#agoraInstalar').innerHTML = pedido ? '<button class="btn" type="button" data-instalar-ja>Instalar agora</button>' : ''; };

  document.addEventListener('click', e => {
    if (e.target.closest('[data-instalar-nao]')) { guarda.por('depois'); return mostrar(); }
    if (!e.target.closest('[data-instalar-ja]')) return;
    if (!pedido) return ensinar();
    const p = pedido;
    pedido = null;   // o navegador só deixa usar cada pedido uma vez
    oferecer();
    if (janela && janela.open) janela.close();
    p.prompt();   // se aceitar, o appinstalled esconde os botões
  });
  mostrar();

  /* ---------- já instalado ---------- */
  function dentroDoApp() {
    /* respeita a barrinha de baixo do iPhone */
    document.querySelector('meta[name=viewport]').content += ', viewport-fit=cover';
    /* o app fica aberto por dias e não tem botão de atualizar: ao voltar depois de meia hora, busca a versão nova.
       Não recarrega sem internet nem com algo escrito pela metade. */
    const MEIA_HORA = 30 * 60e3;
    let saiu = 0;
    const escrevendo = () => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]),textarea')].some(i => i.offsetParent && i.value !== i.defaultValue);
    document.addEventListener('visibilitychange', async () => {
      if (document.hidden) { saiu = Date.now(); return; }
      if (!saiu || Date.now() - saiu < MEIA_HORA || escrevendo()) return;
      const r = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' }).catch(() => null);
      if (r && r.ok && !document.hidden && !escrevendo()) location.reload();
    });
  }
})();
