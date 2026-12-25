/* Agradecimento ao cliente depois que o barbeiro marca o atendimento como feito: o que ele ganhou no
   cartão fidelidade (ou o uso do plano), como pagou a visita avulsa (no site ou pessoalmente, depois do
   supabase/pago.sql) e, até a data do js/config.js, a pergunta da caixinha de Natal.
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
  X.ganhou = (cli, usos, fid, u, daNoite) => {
    if (u.tipo === 'premio') return `Você usou seu prêmio: <strong>${E.esc(u.servico.toLowerCase())}</strong>. Você merece!`;
    if (u.tipo !== 'avulso') {
      const p = cli.inicio && E.PLANOS[cli.plano]; if (!p) return '';
      const n = E.noCiclo(usos, E.ciclo(cli.inicio)).length, r = p.limite - n;
      return n ? `Este foi o <strong>${n}º de ${p.limite}</strong> atendimentos do seu plano neste ciclo. ${r > 0 ? `Você ainda tem ${r}.` : 'Você aproveitou todos!'}` : '';
    }
    if (!fid.cfg || !fid.cfg.ligado) return '';
    const mais = fid.carimbos.filter(c => daNoite.some(x => x.id === c.uso_id)).length; if (!mais) return '';
    const st = L.estado(fid.carimbos, fid.cfg, cli.id);
    return `<strong>Parabéns! Você ganhou mais ${mais === 1 ? '1 carimbo' : `${mais} carimbos`}.</strong> ${st.pronto ? `Seu prêmio está liberado: ${E.esc(fid.cfg.premio)}! 🎉` : `${fid.cfg.meta - st.n === 1 ? 'Falta só 1' : `Faltam ${fid.cfg.meta - st.n}`} para ganhar: ${E.esc(fid.cfg.premio)}.`}`;
  };

  const noite = u => F.iso(new Date(new Date(u.data) - 4 * 36e5));      // a noite vai até as 4h
  const semPreco = t => String(t).replace(/ \(R\$ [\d.,]+\)$/, '');
  const link = l => { const k = l.length === 1 && Object.keys(F.SERV).find(k => F.SERV[k] === l[0].servico && F.VALOR[k] === Number(l[0].valor)); return k ? E.cfg[F.PAGAR[k].link] : ''; };

  /* ---------- pagamento da visita ---------- */
  let box = null, conta = [], antes = null, tela = '', erro = '';
  const total = () => conta.reduce((s, u) => s + Number(u.valor), 0);
  /* pergunta = falta dizer; dito = o barbeiro ainda vai conferir; ok = conferido; adiantado = já tinha tocado em pagar antes do corte */
  const estado = () => !conta.length ? '' : conta.every(u => u.pago_ok) ? 'ok' : conta.every(u => u.pago_como && u.pago_ok !== false) ? 'dito' : antes ? 'adiantado' : 'pergunta';
  function pagamento() {
    const e = estado(), v = total(), l = link(conta), nome = conta.map(u => E.esc(semPreco(u.servico) + (u.pessoa ? ` de ${u.pessoa}` : ''))).join(' e '), err = `<p class="msg err" role="alert">${E.esc(erro)}</p>`;
    if (!e) return '';
    if (e === 'ok' || e === 'adiantado' && antes.status === 'pago') return '<p class="msg">Pagamento confirmado pelo barbeiro ✓</p>';
    if (e === 'adiantado') return '<p class="msg">Você avisou que pagou pelo site. O barbeiro vai conferir.</p>';
    if (e === 'dito') return `<p class="msg">Anotado: você pagou ${conta[0].pago_como === 'site' ? 'no site' : 'pessoalmente'}. O barbeiro vai conferir.</p><button class="cxn" type="button" data-pg="corrigir">Marquei errado, corrigir</button>${err}`;
    if (tela === 'site') return `<p><strong>${nome}: ${F.reais(v)}</strong></p>${P.chave ? P.bloco(P.chave, v, 'BARBEARIA') : ''}${l ? `<a class="btn ghost" target="_blank" rel="noopener" href="${E.esc(l)}">${P.chave ? 'Prefiro pagar pela InfinitePay' : 'Pagar pela InfinitePay'}</a>` : ''}
      <button class="btn ${P.chave ? 'ghost' : ''}" type="button" data-pg="site">Já paguei, avisar o barbeiro</button>${err}<button class="cxn" type="button" data-pg="voltar">Voltar</button>`;
    return `${conta.some(u => u.pago_ok === false) ? '<p class="msg err">O barbeiro não encontrou o seu pagamento. Fale com ele ou escolha de novo.</p>' : ''}<p><strong>${nome}: ${F.reais(v)}</strong><br>Como você quer acertar?</p>
      <div class="cxv">${P.chave || l ? '<button class="btn" type="button" data-pg="abrir">Pagar no site</button>' : ''}<button class="btn ghost" type="button" data-pg="pessoal">Paguei pessoalmente</button></div>${err}`;
  }
  function pintar() {
    const d = box.querySelector('.cxpg'), h = pagamento();
    if (d.dataset.h !== h) { d.dataset.h = h; d.innerHTML = h; P.desenhar(d); }     // não apaga o Pix que está aberto
    box.querySelector('.cxfim').classList.toggle('hide', estado() === 'pergunta');  // primeiro o pagamento, depois fecha
  }
  async function pagou(b) {
    const q = b.dataset.pg; erro = '';
    if (q === 'abrir' || q === 'voltar') { tela = q === 'abrir' ? 'site' : ''; return pintar(); }
    if (q === 'corrigir') { conta.forEach(u => { u.pago_como = null; }); tela = ''; return pintar(); }
    b.disabled = true;
    try { await F.informarPago(conta.map(u => u.id), q); conta.forEach(u => { u.pago_como = q; u.pago_ok = null; }); tela = ''; }
    catch (e) { erro = /conferido/.test(e.message) ? e.message + '.' : 'Não conseguimos avisar agora. Tente de novo ou fale com o barbeiro.'; }
    b.disabled = false; pintar();
  }
  /* o barbeiro conferiu enquanto a tela estava aberta */
  X.atualizar = async () => {
    if (!box || estado() !== 'dito' || E.demo) return box && pintar();
    const r = await E.sb.from('usos').select('id,pago_como,pago_ok').in('id', conta.map(u => u.id));
    if (r.error || !box || estado() !== 'dito') return;
    r.data.forEach(n => { const u = conta.find(x => x.id === n.id); if (u) Object.assign(u, n); });
    pintar();
  };

  /* ---------- caixinha ---------- */
  const caixinha = () => {
    const op = chave ? VALORES : [...VALORES, 'outro'].filter(v => links[v]), nome = v => v === 'outro' ? 'Outro valor' : P.reais(v);
    const bt = v => chave ? `<button class="btn ghost" type="button" data-cx="${v}">${nome(v)}</button>` : `<a class="btn ghost" data-cxlink target="_blank" rel="noopener" href="${E.esc(links[v])}">${nome(v)}</a>`;
    return `<p class="cxq">Quer deixar uma <strong>caixinha de ${E.hojeISO() < C.ate.slice(0, 4) + '-12-26' ? 'Natal' : 'fim de ano'}</strong> para o Enyto? 🎄 <span class="mute">É opcional e separada do valor do corte.</span></p>
      ${chave ? '<form class="cxf" novalidate><label>Digite o valor que quiser<input id="cxOutro" inputmode="decimal" autocomplete="off" placeholder="Ex.: 15"></label><button class="btn" type="submit">Doar</button></form><p class="msg err" id="cxErro" role="alert"></p><p class="mute">Ou toque em um valor:</p>' : ''}
      <div class="cxv cx3">${op.map(bt).join('')}</div><div class="cxp" aria-live="polite"></div><button class="cxn" type="button" data-cx="nao">Agora não</button>`;
  };

  const tirar = () => { if (box) box.remove(); box = null; };
  /* no topo, acima da fila, por 3 dias: quem não estava com a tela aberta na hora também vê. Fechou, não volta */
  let vez = 0;
  X.mostrar = async (antesDe, cli, usos, fid) => {
    const esta = ++vez, u = usos.find(x => { const d = Date.now() - new Date(x.data); return d >= 0 && d < DIAS * 864e5; });   // usos vem do mais novo para o mais antigo
    if (!u) return tirar();
    const daNoite = usos.filter(x => noite(x) === noite(u)), novos = daNoite.filter(x => x.tipo === 'avulso' && Number(x.valor) > 0 && ('pago_como' in x || E.demo));
    /* pagamento feito pelo quadro Pagamento pouco antes ou depois do corte vale para esta visita */
    const pg = novos.length ? (await F.pagamentos(cli.id).catch(() => null) || []).filter(g => !F.PAGAR[g.tipo].plano && g.status !== 'cancelado' && new Date(g.criado_em) > new Date(u.data) - 18 * 36e5).pop() : null;
    if (esta !== vez) return;                                                       // chegou uma visita mais nova enquanto buscava
    conta = novos; antes = pg || null;
    if (ler(VISTO) === String(u.id) && estado() !== 'pergunta') return tirar();
    const txt = [...new Set(daNoite.map(x => X.ganhou(cli, usos, fid, x, daNoite)))].filter(Boolean).join('<br>');
    if (box && box.dataset.uso === String(u.id)) { box.querySelector('.cxg').innerHTML = txt; return pintar(); }
    tirar(); tela = erro = '';
    box = document.createElement('section');
    box.className = 'card anim cx'; box.dataset.uso = u.id; box.setAttribute('aria-label', 'Obrigado pela visita');
    box.innerHTML = `<h3>Obrigado pela visita! 💚</h3><p class="cxg">${txt}</p><div class="cxpg" aria-live="polite"></div>${X.ativa() ? `<div class="cxc">${caixinha()}</div>` : ''}<button class="cxn cxfim" type="button" data-cx="fechar">Fechar</button>`;
    box.addEventListener('click', clicou);
    box.addEventListener('pixcopiado', e => { if (!e.target.closest('.cxc')) return; e.target.querySelector('.msg').textContent += ' Muito obrigado pelo carinho!'; guardar(FEITO, '1'); box.querySelector('.cxc .cxn').classList.add('hide'); });
    box.addEventListener('submit', e => {
      e.preventDefault();
      const v = X.valor(box.querySelector('#cxOutro').value);
      box.querySelector('#cxErro').textContent = v ? '' : `Digite um valor de ${P.reais(MIN)} a ${P.reais(MAX)}.`;
      if (v) { marca(null); pix(v); }
    });
    antesDe.before(box); pintar();
  };

  const passo = h => { box.querySelector('.cxp').innerHTML = h; };
  const marca = b => box.querySelectorAll('.cxc .cxv .btn').forEach(x => x.setAttribute('aria-pressed', x === b));
  function pix(v) { const d = box.querySelector('.cxp'); passo(P.bloco(chave, v, 'CAIXINHA')); P.desenhar(d); d.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  function clicou(e) {
    const pg = e.target.closest('[data-pg]'); if (pg) return pagou(pg);
    if (e.target.closest('[data-cxlink]')) { guardar(FEITO, '1'); passo('<p class="msg">O pagamento abriu em outra aba. Muito obrigado pelo carinho!</p>'); return; }
    const b = e.target.closest('[data-cx]'); if (!b) return;
    const q = b.dataset.cx;
    if (q === 'fechar') { guardar(VISTO, box.dataset.uso); return tirar(); }
    if (q === 'nao') { guardar(FEITO, '1'); return box.querySelector('.cxc').remove(); }
    marca(b); box.querySelector('#cxErro').textContent = ''; pix(+q);
  }
})();
