/* Agradecimento ao cliente depois que o barbeiro marca o atendimento como feito: o que ele ganhou no
   cartão fidelidade (ou o uso do plano) e, até a data do js/config.js, a pergunta da caixinha de Natal.
   A caixinha é opcional, em Pix ou link separado, e não entra no valor do corte. */
(function () {
  const E = window.EnytoApp, F = E.fila, L = E.fidelidade, P = E.pix, C = E.cfg.caixinha || {}, links = C.links || {};
  const X = E.caixinha = {}, FEITO = 'enyto-caixinha-' + (C.ate || '').slice(0, 4), VISTO = 'enyto-obrigado';
  const VALORES = [5, 10, 20], MIN = 1, MAX = 500, DIAS = 3;
  const ler = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* só não lembra na próxima visita */ } };
  const temLink = Object.values(links).some(Boolean), chave = P.valida(C.pix) || (temLink ? '' : P.chave);

  X.ativa = () => !!C.ate && E.hojeISO() <= C.ate && !!(chave || temLink) && !ler(FEITO);
  X.valor = t => { const s = String(t).replace(/[R$\s]/g, ''); if (!/^\d+([.,]\d{1,2})?$/.test(s)) return null; const v = +s.replace(',', '.'); return v >= MIN && v <= MAX ? v : null; };

  /* o que este atendimento rendeu: prêmio usado, uso do plano ou carimbo no cartão */
  X.ganhou = (cli, usos, fid, u, noite) => {
    if (u.tipo === 'premio') return `Você usou seu prêmio: <strong>${E.esc(u.servico.toLowerCase())}</strong>. Você merece!`;
    if (u.tipo !== 'avulso') {
      const p = cli.inicio && E.PLANOS[cli.plano]; if (!p) return '';
      const n = E.noCiclo(usos, E.ciclo(cli.inicio)).length, r = p.limite - n;
      return n ? `Este foi o <strong>${n}º de ${p.limite}</strong> atendimentos do seu plano neste ciclo. ${r > 0 ? `Você ainda tem ${r}.` : 'Você aproveitou todos!'}` : '';
    }
    if (!fid.cfg || !fid.cfg.ligado) return '';
    const mais = fid.carimbos.filter(c => (noite || [u]).some(x => x.id === c.uso_id)).length; if (!mais) return '';
    const st = L.estado(fid.carimbos, fid.cfg, cli.id);
    return `<strong>Parabéns! Você ganhou mais ${mais === 1 ? '1 carimbo' : `${mais} carimbos`}.</strong> ${st.pronto ? `Seu prêmio está liberado: ${E.esc(fid.cfg.premio)}! 🎉` : `${fid.cfg.meta - st.n === 1 ? 'Falta só 1' : `Faltam ${fid.cfg.meta - st.n}`} para ganhar: ${E.esc(fid.cfg.premio)}.`}`;
  };

  const caixinha = () => {
    const op = chave ? [...VALORES, 'outro'] : [...VALORES, 'outro'].filter(v => links[v]), nome = v => v === 'outro' ? 'Outro valor' : P.reais(v);
    const bt = v => chave ? `<button class="btn ghost" type="button" data-cx="${v}">${nome(v)}</button>` : `<a class="btn ghost" data-cxlink target="_blank" rel="noopener" href="${E.esc(links[v])}">${nome(v)}</a>`;
    return `<p class="cxq">Quer deixar uma <strong>caixinha de ${E.hojeISO() < C.ate.slice(0, 4) + '-12-26' ? 'Natal' : 'fim de ano'}</strong> para o Enyto? 🎄 <span class="mute">É opcional e separada do valor do corte.</span></p>
      <div class="cxv">${op.map(bt).join('')}</div><div class="cxp" aria-live="polite"></div>`;
  };

  let box = null;
  const tirar = () => { if (box) box.remove(); box = null; };
  /* no topo, acima da fila, por 3 dias: quem não estava com a tela aberta na hora também vê. Fechou, não volta */
  X.mostrar = (antesDe, cli, usos, fid) => {
    const u = usos.find(x => { const d = Date.now() - new Date(x.data); return d >= 0 && d < DIAS * 864e5; });   // usos vem do mais novo para o mais antigo
    if (!u || ler(VISTO) === String(u.id)) return tirar();
    const noite = usos.filter(x => Math.abs(new Date(x.data) - new Date(u.data)) < 12 * 36e5);   // a dele e a de quem ele levou
    const txt = X.ganhou(cli, usos, fid, noite.find(x => !x.pessoa) || u, noite);
    if (box && box.dataset.uso === String(u.id)) { box.querySelector('.cxg').innerHTML = txt; return; }   // não apaga o Pix que está aberto
    tirar();
    const cx = X.ativa();
    box = document.createElement('section');
    box.className = 'card anim cx'; box.dataset.uso = u.id; box.setAttribute('aria-label', 'Obrigado pela visita');
    box.innerHTML = `<h3>Obrigado pela visita! 💚</h3><p class="cxg">${txt}</p>${cx ? caixinha() : ''}<button class="cxn" type="button" data-cx="nao">${cx ? 'Agora não' : 'Fechar'}</button>`;
    box.addEventListener('click', clicou);
    box.addEventListener('pixcopiado', () => { box.querySelector('.pix .msg').textContent += ' Muito obrigado pelo carinho!'; respondeu(); });
    box.addEventListener('submit', e => {
      e.preventDefault();
      const v = X.valor(box.querySelector('#cxOutro').value);
      if (!v) { box.querySelector('#cxErro').textContent = `Digite um valor de ${P.reais(MIN)} a ${P.reais(MAX)}.`; return; }
      pix(v);
    });
    antesDe.before(box);
  };

  const passo = h => { box.querySelector('.cxp').innerHTML = h; };
  const respondeu = () => { guardar(FEITO, '1'); box.querySelector('.cxn').textContent = 'Fechar'; };
  function pix(v) { passo(P.bloco(chave, v, 'CAIXINHA')); P.desenhar(box); }
  function clicou(e) {
    if (e.target.closest('[data-cxlink]')) { respondeu(); passo('<p class="msg">O pagamento abriu em outra aba. Muito obrigado pelo carinho!</p>'); return; }
    const b = e.target.closest('[data-cx]'); if (!b) return;
    const q = b.dataset.cx;
    if (q === 'nao') { guardar(VISTO, box.dataset.uso); if (box.querySelector('.cxq')) guardar(FEITO, '1'); tirar(); return; }
    box.querySelectorAll('.cxv .btn').forEach(x => x.setAttribute('aria-pressed', x === b));
    if (q !== 'outro') return pix(+q);
    passo(`<form novalidate><label>Qual valor?<input id="cxOutro" inputmode="decimal" autocomplete="off" placeholder="Ex.: 15"></label><p class="msg err" id="cxErro"></p><button class="btn" type="submit">Continuar</button></form>`);
    box.querySelector('#cxOutro').focus();
  }
})();
