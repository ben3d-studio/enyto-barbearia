/* Indicação por link: quem indica ganha quando o amigo corta. Usado por cliente.html e admin.html. Carrega depois do voucher.js */
(function () {
  const E = window.EnytoApp, F = E.fila, L = E.fidelidade, V = E.voucher, I = E.indicacao = {}, D = E.demoDB;
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  const falta = e => !!e && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code);   // o indicacao.sql ainda não rodou
  const n1 = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  I.PREMIO = 'Corte por indicação';                                  // o mesmo nome do indicacao.sql
  I.link = codigo => new URL('cliente.html#indica=' + encodeURIComponent(codigo), location.href).href;
  I.convite = codigo => `Eu corto na Enyto Barbearia e recomendo! Faça seu cadastro por este link e entre na fila pelo celular, sem esperar em pé:\n${I.link(codigo)}`;

  /* ---------- cliente ---------- */
  /* null = o banco ainda não tem indicação: nada aparece */
  I.minha = async id => {
    if (E.demo) return minhaDemo(id);
    const r = await E.sb.rpc('minha_indicacao');
    return r.error ? null : r.data;
  };
  /* devolve '' se deu certo, ou o motivo */
  I.usar = async (codigo, id) => E.demo ? usarDemo(codigo, id) : ok(await E.sb.rpc('usar_indicacao', { p_codigo: codigo }));

  /* o código que veio no link fica guardado até a pessoa entrar */
  const COFRE = 'enyto-indicacao';
  let memoria = '';
  I.guardado = novo => {
    try { if (novo === undefined) return localStorage.getItem(COFRE) || ''; novo ? localStorage.setItem(COFRE, novo) : localStorage.removeItem(COFRE); } catch (e) { if (novo !== undefined) memoria = novo; }
    return memoria;
  };
  I.doLink = () => { const m = location.hash.match(/^#indica=(.+)$/); try { return m ? decodeURIComponent(m[1]).slice(0, 40) : ''; } catch (e) { return ''; } };

  const placar = m => !m.amigos ? 'Ninguém se cadastrou pelo seu link ainda.' : `${n1(m.amigos, 'amigo se cadastrou', 'amigos se cadastraram')} pelo seu link${m.valeram ? `, e ${m.valeram === m.amigos ? m.amigos > 1 ? 'todos já cortaram' : 'já cortou' : `${m.valeram} já ${m.valeram === 1 ? 'cortou' : 'cortaram'}`}` : ''}.`;
  /* m = I.minha(); club = assinante; erro = por que o link que a pessoa abriu não valeu */
  I.caixa = (m, club, erro) => {
    if (!m) return '';
    let h = erro ? `<p class="msg err" role="alert">${E.esc(erro)}</p>` : m.de ? `<p class="msg">Você veio pela indicação de <strong>${E.esc(m.de)}</strong>. Boas-vindas!</p>` : '';
    if (!m.ligado || (!club && !m.carimbo)) return h;
    const tem = club && m.livres >= m.meta, noCiclo = Math.min(m.livres, m.meta);
    h += `<div class="card vch ind"><h2>Indique e ganhe<b>${club ? tem ? '1 corte grátis liberado!' : `${n1(m.meta, 'amigo', 'amigos')} = 1 corte grátis` : '1 carimbo por amigo'}</b></h2>
      <p>Mande seu link para quem nunca cortou na Enyto. ${club ? `A cada ${m.meta === 1 ? 'amigo que vier e pagar' : `${m.meta} amigos que vierem e pagarem`}, você ganha 1 corte fora os 4 do seu plano.` : 'Quando seu amigo vier e pagar o primeiro corte, você ganha 1 carimbo extra no cartão fidelidade.'}</p>
      ${club ? `<div class="dots" role="img" aria-label="${noCiclo} de ${m.meta} amigos">${Array.from({ length: m.meta }, (_, i) => `<i class="${i < noCiclo ? 'u' : ''}"></i>`).join('')}</div>` : ''}
      <div class="acoes"><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${E.esc(encodeURIComponent(I.convite(m.codigo)))}">Mandar no WhatsApp</a><button class="btn ghost" type="button" data-copia="${E.esc(I.link(m.codigo))}">Copiar meu link</button></div>
      <p><strong>${placar(m)}</strong>${tem ? ` Avise o barbeiro para usar seu corte, ${L.diasTxt(m.dias)}.` : ''}${!club && m.livres ? ` ${m.livres === 1 ? 'Tem 1 carimbo guardado' : `Tem ${m.livres} carimbos guardados`} para os próximos cartões.` : ''}</p>
      <small>${club ? 'Amigo que vem com voucher conta no primeiro corte que pagar sem o voucher. ' : 'Vale 1 carimbo de indicação por cartão. Se vierem mais amigos, os outros ficam guardados para os próximos. '}Só barba não conta.</small></div>`;
    return h;
  };

  /* ---------- barbeiro ---------- */
  I.carregar = async () => {
    if (E.demo) return { cfg: D.indicaCfg, lista: D.indicacoes };
    const [c, l] = await Promise.all([E.sb.from('indicacao_config').select('*').eq('id', 1).single(), E.sb.from('indicacoes').select('*').order('id', { ascending: false }).limit(1000)]);
    return falta(c.error) || falta(l.error) ? null : { cfg: ok(c), lista: ok(l) };
  };
  I.config = async n => { if (E.demo) Object.assign(D.indicaCfg, n); else ok(await E.sb.from('indicacao_config').update(n).eq('id', 1)); };
  I.cancelar = async i => { if (E.demo) i.cancelada = true; else ok(await E.sb.rpc('indicacao_cancelar', { p_id: i.id })); };

  const livres = (d, id) => d.lista.filter(i => i.padrinho === id && i.valeu_em && !i.premiada_em && !i.cancelada).length;
  /* o assinante já tem corte grátis para usar */
  I.temCorte = (d, c) => !!d && F.club(c) && livres(d, c.id) >= d.cfg.meta_assinante;
  const nomeDe = (clientes, id) => ((clientes.find(c => c.id === id) || {}).nome || 'Cliente').split(' ')[0];
  /* quem indicou este cliente, enquanto a indicação espera o primeiro corte */
  I.origem = (d, id, clientes) => { const i = d && id && d.lista.find(x => x.amigo === id && !x.valeu_em && !x.cancelada); return i ? ` · indicado por ${nomeDe(clientes, i.padrinho)}` : ''; };

  /* ctx = { clientes(), dias(), toast(texto), mudou() } */
  I.aba = (el, ctx) => {
    let d = null, pergunta = null;
    const nome = id => E.esc((ctx.clientes().find(c => c.id === id) || {}).nome || 'Cliente');
    const situ = i => i.cancelada ? 'cancelada' : !i.valeu_em ? 'ainda não cortou' : i.premio_uso ? 'cortou · prêmio usado' : i.premiada_em ? 'cortou · carimbo dado' : 'cortou · prêmio guardado';
    const pessoa = i => `<li><span class="nm">${nome(i.amigo)}<small>${situ(i)}</small></span>${i.cancelada || i.premiada_em ? '' : pergunta === i.id
      ? `<button class="btn perigo sm" type="button" data-i="sim" data-id="${i.id}">Cancelar mesmo</button><button class="btn ghost sm" type="button" data-i="nao">Voltar</button>`
      : `<button class="btn ghost sm" type="button" data-i="cancelar" data-id="${i.id}" aria-label="Cancelar a indicação de ${nome(i.amigo)}">Cancelar</button>`}</li>`;
    function render() {
      el.classList.toggle('hide', !d); if (!d) return;
      const g = d.cfg, vivas = d.lista.filter(i => !i.cancelada), kpi = (n, t) => `<div><b>${n}</b><span>${t}</span></div>`;
      const donos = [...new Set(d.lista.map(i => i.padrinho))].map(id => ({ id, l: d.lista.filter(i => i.padrinho === id) })).sort((a, b) => b.l.filter(i => i.valeu_em).length - a.l.filter(i => i.valeu_em).length || b.l.length - a.l.length);
      el.innerHTML = `<div class="top" style="margin-top:36px"><h1>Indicações</h1></div>
        <p class="mute" style="margin:0 0 18px">Cada cliente tem um link na área dele. O prêmio entra sozinho quando o amigo faz o primeiro corte pago.${g.ligado ? '' : ' <b style="color:var(--am)">Está desligado: ninguém vê o link.</b>'}</p>
        <div class="kpis">${kpi(vivas.length, 'vieram por link')}${kpi(vivas.filter(i => i.valeu_em).length, 'já cortaram')}${kpi(vivas.filter(i => !i.valeu_em).length, 'ainda não vieram')}</div>
        <div class="lista">${donos.map(x => { const c = ctx.clientes().find(y => y.id === x.id) || {}, v = x.l.filter(i => i.valeu_em && !i.cancelada).length;
          return `<article class="cli"><h3>${nome(x.id)}${F.club(c) ? F.COROA : ''}</h3><div class="ren">Trouxe ${v} de ${n1(x.l.length, 'indicado', 'indicados')}${I.temCorte(d, c) ? ' · <b style="color:var(--g)">tem 1 corte grátis para usar</b>' : ''}</div><ol class="indl">${x.l.map(pessoa).join('')}</ol></article>`; }).join('') || '<p class="vazio">Ninguém se cadastrou por indicação ainda.</p>'}</div>
        <details class="boxfid" id="iRegras" style="margin-top:22px"><summary>Regras da indicação</summary><form class="ed" id="fInd">
          <label class="chk full"><input name="ligado" type="checkbox" ${g.ligado ? 'checked' : ''}> Indicação ligada</label>
          <span class="mute full"><b>Avulso:</b> 1 carimbo extra por amigo, no máximo 1 por cartão. Com ele, cada corte sai a ${F.reais(32)} em média.</span>
          <label class="full">Assinante: amigos para ganhar 1 corte<input name="meta" type="number" inputmode="numeric" min="1" max="12" required value="${g.meta_assinante}"></label>
          <span class="mute full" data-conta aria-live="polite">${conta(g.meta_assinante)}</span>
          <div class="acts full"><button class="btn sm" type="submit">Salvar regras</button></div></form></details>`;
    }
    const conta = n => n >= 1 && n <= 12 ? `Cada amigo traz ${F.PRECO.corte} no primeiro corte e custa ${F.reais(Math.round(4000 / n) / 100)} de prêmio. O corte grátis vale ${L.diasTxt(ctx.dias())}.` : 'Escreva de 1 a 12.';
    async function mexer(b, fn, msg) {
      b.disabled = true;
      try { await fn(); pergunta = null; const r = el.querySelector('#iRegras'); if (r) r.open = false; await ctx.mudou(); ctx.toast(msg); } catch (e) { if (b.isConnected) b.disabled = false; ctx.toast(e.message); }
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-i]'); if (!b) return;
      if (b.dataset.i === 'sim') return mexer(b, () => I.cancelar(d.lista.find(i => String(i.id) === b.dataset.id)), 'Indicação cancelada');
      pergunta = b.dataset.i === 'cancelar' ? +b.dataset.id : null; render();
    });
    el.addEventListener('input', e => { if (e.target.name === 'meta') el.querySelector('[data-conta]').innerHTML = conta(+e.target.value); });
    el.addEventListener('submit', e => { e.preventDefault(); const f = e.target; mexer(f.querySelector('[type=submit]'), () => I.config({ ligado: f.ligado.checked, meta_assinante: +f.meta.value }), 'Regras salvas'); });
    /* ao vivo: não redesenha enquanto o barbeiro escreve ou confirma */
    return (novo, tudo) => { d = novo; const r = el.querySelector('#iRegras'); if (tudo || (!pergunta && !(r && r.open))) render(); };
  };

  /* ---------- demonstração: as mesmas regras do indicacao.sql ---------- */
  if (!E.demo) return;
  const ha = n => new Date(Date.now() - n * 864e5).toISOString(), chave = t => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  D.indicaCfg = { ligado: true, meta_assinante: 3 };
  D.indicaCod = { d1: 'RAFAEL-7K3M', d4: 'PEDRO-4QTX' };
  D.indicacoes = [];
  const cli = id => D.clientes.find(c => c.id === id), cod = id => D.indicaCod[id] || (D.indicaCod[id] = `${chave(cli(id).nome.split(' ')[0].normalize('NFD'))}-9WHR`);
  const valido = k => !k.premio_id && F.soma(k.dia, D.fidelidade.validade_dias) >= F.dia();
  const noCartao = id => D.indicacoes.some(i => i.padrinho === id && D.carimbos.some(k => k.id === i.carimbo_id && valido(k)));
  const minhaDemo = id => {
    const l = D.indicacoes.filter(i => i.padrinho === id && !i.cancelada), p = D.indicacoes.find(i => i.amigo === id && !i.valeu_em && !i.cancelada);
    return { ligado: D.indicaCfg.ligado, codigo: cod(id), meta: D.indicaCfg.meta_assinante, carimbo: D.fidelidade.ligado, dias: D.fidelidade.dias, amigos: l.length, valeram: l.filter(i => i.valeu_em).length,
      livres: livres({ lista: D.indicacoes }, id), no_cartao: noCartao(id), de: p ? nomeDe(D.clientes, p.padrinho) : null };
  };
  const usarDemo = (codigo, id) => {
    const dono = Object.keys(D.indicaCod).find(k => chave(D.indicaCod[k]) === chave(codigo)), ja = D.indicacoes.find(i => i.amigo === id);
    if (!dono) return 'Não encontramos esta indicação. Peça o link de novo ao seu amigo.';
    if (dono === id) return 'Este é o seu link. Mande para um amigo que ainda não cortou na Enyto.';
    if (ja) return ja.padrinho === dono ? '' : 'Você já veio pela indicação de outra pessoa.';
    if (F.club(cli(id)) || D.usos.some(u => u.cliente_id === id)) return 'A indicação é só para quem nunca cortou na Enyto, e você já é cliente da casa.';
    D.indicacoes.unshift({ id: 1 + Math.max(0, ...D.indicacoes.map(i => i.id)), padrinho: dono, amigo: id, criado_em: new Date().toISOString(), cancelada: false, valeu_em: null, uso_id: null, premiada_em: null, carimbo_id: null, premio_uso: null });
    return '';
  };
  const espera = id => D.indicacoes.filter(i => i.padrinho === id && i.valeu_em && !i.premiada_em && !i.cancelada).sort((a, b) => a.valeu_em.localeCompare(b.valeu_em));
  const carimba = id => {
    const i = espera(id)[0]; if (!i || F.club(cli(id)) || !D.fidelidade.ligado || noCartao(id)) return;
    const k = 1 + Math.max(0, ...D.carimbos.map(c => c.id));
    D.carimbos.push({ id: k, cliente_id: id, uso_id: null, premio_id: null, dia: F.dia() }); Object.assign(i, { carimbo_id: k, premiada_em: new Date().toISOString() });
  };
  const usa = E.demoUso, desfaz = E.demoDesfazer;
  E.demoUso = u => {
    if (u.tipo === 'premio' && u.servico === I.PREMIO) { espera(u.cliente_id).slice(0, D.indicaCfg.meta_assinante).forEach(i => Object.assign(i, { premiada_em: u.data, premio_uso: u.id })); D.usos.unshift(u); return; }
    usa(u);
    if (D.indicaCfg.ligado && !u.pessoa && (u.tipo === 'plano' || (u.tipo === 'avulso' && E.ficha.valor(u) > 0 && !L.soBarba(u) && !/ com voucher( |$)/.test(u.servico)))) {
      const i = D.indicacoes.find(x => x.amigo === u.cliente_id && !x.valeu_em && !x.cancelada);
      if (i) { Object.assign(i, { valeu_em: new Date().toISOString(), uso_id: u.id }); carimba(i.padrinho); }
    }
    carimba(u.cliente_id);
  };
  E.demoDesfazer = u => {
    D.indicacoes.forEach(i => {
      if (i.premio_uso === u.id) Object.assign(i, { premiada_em: null, premio_uso: null });
      else if (i.uso_id === u.id && !i.premio_uso) {
        const k = D.carimbos.find(c => c.id === i.carimbo_id);
        if (i.premiada_em && (!k || k.premio_id)) return;
        if (k) D.carimbos.splice(D.carimbos.indexOf(k), 1);
        Object.assign(i, { valeu_em: null, uso_id: null, premiada_em: null, carimbo_id: null });
      }
    });
    desfaz(u);
  };
  /* o Rafael, assinante, já trouxe dois */
  [['d7', 'Marcos Silva', 30], ['d8', 'Tiago Rocha', 12]].forEach(([id, nome, n], x) => {
    D.clientes.push({ id, nome, telefone: `(81) 95555-020${x}`, plano: null, inicio: null, ativo: false, email: `${id}@exemplo.com`, nascimento: '1998-03-10', pago_ate: null, desativado_em: null, trocar_senha: false, criado_em: ha(n + 1) });
    D.usos.push({ id: 980 + x, cliente_id: id, tipo: 'avulso', servico: 'Corte', data: ha(n) });
    D.indicacoes.unshift({ id: x + 1, padrinho: 'd1', amigo: id, criado_em: ha(n + 1), cancelada: false, valeu_em: ha(n), uso_id: 980 + x, premiada_em: null, carimbo_id: null, premio_uso: null });
  });
})();
