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
#comoInstalar{color:var(--ink);background:var(--card);border:1px solid var(--lv);border-radius:24px;padding:24px;width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto}
#comoInstalar::backdrop{background:rgb(0 0 0/calc(.72*var(--sombra)))}
#comoInstalar h2{font-size:24px;font-weight:800;line-height:1.15}
#comoInstalar ol{margin:18px 0;padding-left:24px;display:grid;gap:12px}
#comoInstalar li::marker{color:var(--g);font-weight:700}
#comoInstalar p{margin:0 0 18px;color:var(--mute);font-size:15px}
#comoInstalar svg{width:20px;height:20px;vertical-align:-4px;color:var(--g)}
#comoInstalar .bts{display:flex;flex-wrap:wrap;gap:10px}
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
  });
  addEventListener('appinstalled', () => { guarda.por('instalado'); pedido = null; mostrar(); });

  const COMPARTILHAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2"/></svg>';
  const passos = () => embutido
    ? [`Toque em <b>Copiar o link</b>, aqui embaixo.`, `Abra o <b>${ios ? 'Safari' : 'Chrome'}</b> e cole o link.`, 'Lá, toque de novo em <b>Instalar no celular</b>.']
    : ios
      ? [`Toque em <b>Compartilhar</b> ${COMPARTILHAR}. Se não aparecer, toque antes nos <b>três pontinhos</b>.`, 'Role a lista e toque em <b>Adicionar à Tela de Início</b>.', 'Se aparecer <b>Abrir como app</b>, deixe ligado e toque em <b>Adicionar</b>.']
      : ['Toque no <b>menu do navegador</b> (três pontinhos ou três risquinhos).', 'Toque em <b>Adicionar à tela inicial</b> ou <b>Instalar app</b>.', 'Confirme em <b>Instalar</b>.'];

  function ensinar() {
    if (!janela) {
      janela = document.createElement('dialog');
      janela.id = 'comoInstalar';
      janela.setAttribute('aria-labelledby', 'tInstalar');
      janela.innerHTML = `<h2 id="tInstalar">${embutido ? `Abra no ${ios ? 'Safari' : 'Chrome'} para instalar` : `Instalar ${painel ? 'o painel' : 'a Enyto'} no celular`}</h2>
        <ol>${passos().map(p => `<li>${p}</li>`).join('')}</ol>
        <p>O ícone aparece junto dos outros apps. Na primeira vez, pode ser preciso entrar com e-mail e senha.</p>
        <div class="bts">${embutido ? '<button class="btn" type="button" data-copiar>Copiar o link</button>' : ''}<button class="btn ${embutido ? 'ghost' : ''}" type="button" data-fechar>${embutido ? 'Fechar' : 'Entendi'}</button></div>`;
      janela.addEventListener('click', async e => {
        if (e.target === janela || e.target.closest('[data-fechar]')) return janela.close();
        const b = e.target.closest('[data-copiar]');
        if (!b) return;
        const link = location.origin + location.pathname;
        try { await navigator.clipboard.writeText(link); b.textContent = 'Link copiado'; }
        catch { b.replaceWith(Object.assign(document.createElement('b'), { textContent: link })); }
      });
      document.body.append(janela);
    }
    janela.showModal();
  }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-instalar-nao]')) { guarda.por('depois'); return mostrar(); }
    if (!e.target.closest('[data-instalar-ja]')) return;
    if (!pedido) return ensinar();
    const p = pedido;
    pedido = null;   // o navegador só deixa usar cada pedido uma vez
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
