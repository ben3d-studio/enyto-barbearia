/* Vouchers: o assinante indica um amigo, que ganha desconto. Usado por cliente.html e admin.html */
(function () {
  const E = window.EnytoApp, F = E.fila, L = E.fidelidade, V = E.voucher = {}, D = E.demoDB;
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  const falta = e => !!e && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code);   // o vouchers.sql ainda não rodou
  const semana = iso => new Date(iso + 'T12:00').getDay();
  const arred = v => Math.round(v * 100) / 100;

  /* a mesma conta de voucher_preco() no banco */
  V.preco = (v, k) => Math.max(0, arred(v.em_reais ? F.VALOR[k] - v.desconto : F.VALOR[k] * (100 - v.desconto) / 100));
  V.txt = v => v.em_reais ? F.reais(v.desconto) : `${v.desconto}%`;
  V.vale = (v, dia) => !!v && v.vence >= dia && v.dias.includes(semana(dia));
  V.situacao = v => ['aberto', 'ativado'].includes(v.status) && v.vence < F.dia() ? 'vencido' : v.status;
  V.link = codigo => new URL('cliente.html#voucher=' + encodeURIComponent(codigo), location.href).href;
  const NOMES = { corte: 'corte', combo: 'corte + barba', barba: 'só barba' };
  V.lista = (v, normal) => { const l = Object.keys(NOMES).map(k => `${NOMES[k]} por ${F.reais(V.preco(v, k))}${normal ? ` (normal ${F.PRECO[k]})` : ''}`); return `${l.slice(0, -1).join(', ')} ou ${l[l.length - 1]}`; };
  const precos = v => V.lista(v, true);
  const regra = v => `${v.so_novo ? 'Vale na primeira visita' : 'Vale uma vez'}, ${L.diasTxt(v.dias)}, até ${F.dm(v.vence)}`;
  /* mensagem pronta para o convidado */
  V.convite = v => `Tenho um voucher da Enyto Barbearia para você: ${precos(v)}.\n\n${regra(v)}. Faça seu cadastro por este link e o desconto entra sozinho:\n${V.link(v.codigo)}\n\nCódigo: ${v.codigo}`;
  const wa = (texto, tel) => `https://wa.me/${tel ? '55' + F.telNum(tel) : ''}?text=${encodeURIComponent(texto)}`;
  V.copiar = (t, avisa) => (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => avisa('Copiado'), () => avisa('Não copiou. Selecione o código e copie.'));

  /* ---------- barbeiro: dados ---------- */
  /* null = o banco ainda não tem vouchers */
  V.carregar = async () => {
    if (E.demo) return { cfg: D.voucherCfg, lista: D.vouchers };
    const [c, l] = await Promise.all([
      E.sb.from('voucher_config').select('*').eq('id', 1).single(),
      E.sb.from('vouchers').select('*').order('id', { ascending: false }).limit(500)
    ]);
    return falta(c.error) || falta(l.error) ? null : { cfg: ok(c), lista: ok(l) };
  };
  V.criar = async n => E.demo ? criarDemo(n) : ok(await E.sb.rpc('criar_voucher', { p_padrinho: n.padrinho || null, p_para: n.para || null, p_codigo: n.codigo || null, p_desconto: n.desconto, p_em_reais: n.em_reais, p_so_novo: n.so_novo }));
  V.doMes = async () => {
    if (!E.demo) return ok(await E.sb.rpc('criar_vouchers_do_mes'));
    const l = faltam(D.clientes, { cfg: D.voucherCfg, lista: D.vouchers }); l.forEach(c => criarDemo({ padrinho: c.id })); return l.length;
  };
  V.mudar = async (v, n) => {
    if (!E.demo) return ok(await E.sb.rpc('mudar_voucher', { p_id: v.id, p_para: n.para || null, p_vence: n.vence, p_desconto: n.desconto, p_em_reais: n.em_reais }));
    Object.assign(v, n);
  };
  V.cancelar = async v => { if (E.demo) v.status = 'cancelado'; else ok(await E.sb.rpc('cancelar_voucher', { p_id: v.id })); };
  V.config = async n => { if (E.demo) Object.assign(D.voucherCfg, n); else ok(await E.sb.from('voucher_config').update(n).eq('id', 1)); };

  /* ---------- cliente: dados ---------- */
  V.meus = async id => {
    if (E.demo) return meusDemo(id);
    const r = await E.sb.rpc('meus_vouchers');
    return r.error ? null : r.data;
  };
  /* devolve '' se deu certo, ou o motivo */
  V.ativar = async (codigo, id) => E.demo ? ativarDemo(codigo, id) : ok(await E.sb.rpc('ativar_voucher', { p_codigo: codigo }));

  /* o código que veio no link fica guardado até a pessoa entrar */
  const COFRE = 'enyto-voucher';
  V.guardado = novo => {
    try { if (novo === undefined) return localStorage.getItem(COFRE) || ''; novo ? localStorage.setItem(COFRE, novo) : localStorage.removeItem(COFRE); } catch (e) { V.memoria = novo === undefined ? V.memoria : novo; }
    return V.memoria || '';
  };
  V.doLink = () => { const m = location.hash.match(/^#voucher=(.+)$/); try { return m ? decodeURIComponent(m[1]).slice(0, 40) : ''; } catch (e) { return ''; } };

  /* ---------- cliente: tela ---------- */
  /* m = V.meus(); club = assinante; e = { codigo, erro, novo } */
  V.caixa = (m, club, e) => {
    const erro = e.erro ? `<p class="msg err" role="alert">${E.esc(e.erro)}</p>` : '';
    if (m.meu) {
      const v = m.meu, linha = (k, t) => `<li><span>${t}</span><b><s>${F.PRECO[k]}</s> ${F.reais(V.preco(v, k))}</b></li>`;
      return `<div class="card vch"><h2>Seu voucher está valendo<b>${V.txt(v)} de desconto</b></h2>
        <ul>${linha('corte', 'Corte')}${linha('combo', 'Corte + barba')}${linha('barba', 'Só barba')}</ul>
        <p>${regra(v)}. O desconto entra sozinho quando você entra na fila, e você paga na barbearia.${v.de ? ` Indicação de <strong>${E.esc(v.de)}</strong>.` : ''}</p>
        ${m.carimbo ? '<p>O que você pagar com o voucher também <strong>soma no seu cartão fidelidade</strong>.</p>' : ''}<small>Código ${E.esc(v.codigo)}</small></div>`;
    }
    if (club) {
      const l = m.dar.filter(v => ['aberto', 'ativado'].includes(v.status)), usado = m.dar.find(v => v.status === 'usado');
      if (!l.length) return erro + (usado ? `<div class="card vch"><h2>Obrigado por indicar!<b>Seu voucher foi usado</b></h2><p>O código ${E.esc(usado.codigo)} trouxe um cliente novo. Quando houver outro para dar, ele aparece aqui.</p></div>` : '');
      return erro + l.map(v => `<div class="card vch"><h2>Voucher para dar a um amigo<b>${V.txt(v)} de desconto</b></h2><p class="cod">${E.esc(v.codigo)}</p>
        <p>Seu amigo paga ${precos(v)}. ${regra(v)}.</p>
        ${v.status === 'ativado' ? '<p><strong>Seu amigo já guardou este voucher.</strong> Agora é só ele vir.</p>' : `<div class="acoes"><a class="btn" target="_blank" rel="noopener" href="${E.esc(wa(V.convite(v)))}">Mandar no WhatsApp</a><button class="btn ghost" type="button" data-copia="${E.esc(V.convite(v))}">Copiar convite</button></div>`}</div>`).join('');
    }
    return `<details class="card vch tenho" ${e.novo || e.erro || e.codigo ? 'open' : ''}><summary>Tenho um voucher</summary><form id="fVou" novalidate><label>Código do voucher<input id="codVou" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Ex.: RAFAEL-7K3M" value="${E.esc(e.codigo || '')}"></label>${erro}<button class="btn" type="submit">Usar voucher</button></form></details>`;
  };
  /* preço na escolha do serviço, com o valor normal riscado */
  V.precoFila = (m, k, dia) => m && V.vale(m.meu, dia) ? `<s>${F.PRECO[k]}</s> ${F.reais(V.preco(m.meu, k))}` : F.PRECO[k];
  V.foraDoDia = (m, dia) => m && m.meu && !V.vale(m.meu, dia) ? `<p class="avisov">Nesta noite seu voucher não vale. ${regra(m.meu)}.</p>` : '';

  /* ---------- barbeiro: aba Vouchers ---------- */
  const mes = v => v.mes || String(v.criado_em).slice(0, 7) + '-01';
  const recebeu = (d, id) => d.lista.filter(v => v.padrinho === id && v.status !== 'cancelado' && mes(v).slice(0, 7) === F.dia().slice(0, 7)).length;
  const faltam = (clientes, d) => d.cfg.limite_mes < 1 ? [] : clientes.filter(c => F.club(c) && !c.admin && !c.desativado_em && !recebeu(d, c.id));
  /* o voucher deste cliente que vale hoje, para registrar uma visita fora da fila */
  V.deHoje = (d, c) => d && !F.club(c) && d.lista.find(v => v.cliente_id === c.id && v.status === 'ativado' && V.vale(v, F.dia())) || null;
  V.botoes = (d, c, acao) => { const v = V.deHoje(d, c); return !v ? '' : Object.keys(F.SERV).map(k => `<button class="btn sm" data-a="${acao}" data-t="avulso" data-id="${E.esc(c.id)}" data-s="${F.SERV[k]} com voucher (${F.reais(V.preco(v, k))})">Voucher: ${F.SERV[k]} · ${F.reais(V.preco(v, k))}</button>`).join(''); };
  V.origem = (d, id, clientes) => { const v = d && id && d.lista.find(x => x.id === id), p = v && clientes.find(c => c.id === v.padrinho); return p ? ` · indicado por ${p.nome.split(' ')[0]}` : ''; };

  const NOME = { aberto: 'Para dar', ativado: 'Guardado', usado: 'Usado', vencido: 'Vencido', cancelado: 'Cancelado' };
  const conta = v => {                                                 // quanto o cliente paga, na hora em que se escreve
    const max = v.em_reais ? F.VALOR.combo : 100;
    if (!Number.isInteger(v.desconto) || v.desconto < 1 || v.desconto > max) return { ok: false, h: `<span class="mute">Escreva um desconto de 1 a ${max}, sem centavos.</span>` };
    const c = V.preco(v, 'corte'), b = V.preco(v, 'combo'), s = V.preco(v, 'barba');
    return { ok: true, h: `<span>O cliente paga <b>${F.reais(c)}</b> no corte, <b>${F.reais(b)}</b> no corte + barba e <b>${F.reais(s)}</b> só na barba.</span>${c < F.VALOR.corte / 2 ? `<small>Desconto alto: você recebe ${F.reais(c)} de um corte de ${F.PRECO.corte}, e o tempo na cadeira é o mesmo.</small>` : ''}` };
  };
  const campos = v => `<label>Desconto<input name="desconto" type="number" inputmode="numeric" min="1" max="100" step="1" required value="${v.desconto}"></label>
      <label>Em<select name="em"><option value="pct">% por cento</option><option value="reais" ${v.em_reais ? 'selected' : ''}>R$ reais</option></select></label>
      <div class="full conta" data-conta aria-live="polite">${conta(v).h}</div>`;
  const ler = f => ({ desconto: Number(f.desconto.value), em_reais: f.em.value === 'reais' });

  /* ctx = { clientes(), fid(), toast(texto), mudou() } */
  V.aba = (el, ctx) => {
    let d = null, abre = null, modo = null, criado = null;
    const nome = id => { const c = ctx.clientes().find(x => x.id === id); return c ? c.nome || 'Sem nome' : ''; };
    const tel = id => (ctx.clientes().find(x => x.id === id) || {}).telefone;
    const paraDar = v => { const n = nome(v.padrinho).split(' ')[0]; return `Oi, ${n}! Você tem um voucher da Enyto para dar a um amigo: ${precos(v)}.\n\n${regra(v)}. É só encaminhar este link para ele:\n${V.link(v.codigo)}\n\nCódigo: ${v.codigo}`; };
    function linha(v) {
      const s = V.situacao(v), ab = abre === v.id, id = v.id, b = (a, t, cls = 'ghost ') => `<button class="btn ${cls}sm" type="button" data-v="${a}" data-id="${id}">${t}</button>`;
      const dono = v.padrinho ? `Assinante: ${nome(v.padrinho)}` : 'Da barbearia', quem = nome(v.cliente_id), vivo = s === 'aberto' || s === 'ativado';
      let h = `<article class="cli" id="v-${id}"><h3><button class="linha" type="button" data-v="abre" data-id="${id}" aria-expanded="${ab}"><span class="q">${E.esc(v.codigo)}<small>${E.esc(`${dono}${v.para ? ` · ${v.para}` : ''} · ${V.txt(v)}${vivo ? ` · até ${F.dm(v.vence)}` : ''}`)}</small></span><span class="chip ${s === 'usado' ? 'on' : s === 'ativado' ? 'full' : ''}">${NOME[s]}</span><svg class="seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button></h3>`;
      if (!ab) return h + '</article>';
      h += `<div class="mais"><div class="ren">Paga ${V.lista(v)}. ${regra(v)}.${v.so_novo ? '' : ' Qualquer cliente avulso pode usar.'}</div>
        ${quem ? `<div class="ren">${s === 'usado' ? 'Usado por' : 'Guardado por'} <b style="color:var(--ink)">${E.esc(quem)}</b>${tel(v.cliente_id) ? ` · ${E.esc(tel(v.cliente_id))}` : ''}</div>` : ''}`;
      if (modo === 'editar') h += `<form class="ed" data-edita="${id}">${campos(v)}<label>Vale até<input name="vence" type="date" min="${F.dia()}" required value="${v.vence < F.dia() ? '' : v.vence}"></label><label>Anotação sua<input name="para" maxlength="60" autocomplete="off" placeholder="Ex.: para o Marcos" value="${E.esc(v.para || '')}"></label>${s === 'ativado' ? '<span class="mute full">O convidado já guardou este voucher e vai ver o valor novo.</span>' : ''}<div class="acts full"><button class="btn sm" type="submit">Salvar</button>${b('nao', 'Voltar')}</div></form>`;
      else if (modo === 'cancelar') h += `<div class="conf"><span>Cancelar o voucher <b>${E.esc(v.codigo)}</b>? O código para de valer${quem ? `, e ${E.esc(quem.split(' ')[0])} perde o desconto` : ''}.</span><div class="acts">${b('cancelarSim', 'Cancelar o voucher', 'perigo ')}${b('nao', 'Voltar')}</div></div>`;
      else if (vivo || s === 'vencido') h += `<div class="acts">${s === 'aberto' ? (v.padrinho && F.telOk(tel(v.padrinho)) ? `<a class="btn sm" target="_blank" rel="noopener" href="${E.esc(wa(paraDar(v), tel(v.padrinho)))}">Mandar para ${E.esc(nome(v.padrinho).split(' ')[0])}</a>` : '') + (v.padrinho ? '' : `<a class="btn sm" target="_blank" rel="noopener" href="${E.esc(wa(V.convite(v)))}">Mandar no WhatsApp</a>`) + b('codigo', 'Copiar código') + b('convite', 'Copiar convite') : ''}${b('editar', 'Editar')}${b('cancelar', 'Cancelar')}</div>`;
      else if (s === 'usado') h += '<div class="ren">O valor deste voucher está guardado na visita e não muda mais.</div>';
      return h + '</div></article>';
    }
    function render() {
      if (!d) { el.innerHTML = '<p class="mute">Os vouchers aparecem aqui depois que o arquivo vouchers.sql rodar no Supabase.</p>'; return; }
      const cs = ctx.clientes(), g = d.cfg, novos = faltam(cs, d), club = cs.filter(c => F.club(c) && !c.admin && !c.desativado_em).sort((a, b) => a.nome.localeCompare(b.nome)), fid = ctx.fid().cfg;
      const grupo = s => d.lista.filter(v => s.includes(V.situacao(v))).sort((a, b) => b.id - a.id), vivos = grupo(['aberto', 'ativado']), usados = grupo(['usado']), fim = grupo(['vencido', 'cancelado']);
      const kpi = (n, t) => `<div><b>${n}</b><span>${t}</span></div>`;
      el.innerHTML = `<div class="top"><h1>Vouchers</h1></div>
        ${fid && !fid.ligado ? '<p class="aviso2" style="margin:0 0 18px">O cartão fidelidade está desligado. Ligue em Fila e clientes para a visita do convidado somar no cartão dele.</p>' : ''}
        <div class="noite vmes"><div class="cab"><div><h2>Um para cada assinante</h2><span class="mute">${V.txt(g)} de desconto: corte por ${F.reais(V.preco(g, 'corte'))} e corte + barba por ${F.reais(V.preco(g, 'combo'))}.</span></div>
          ${novos.length ? `<button class="btn" type="button" data-v="mes">Criar ${novos.length === 1 ? `para ${E.esc(novos[0].nome.split(' ')[0])}` : `os ${novos.length} que faltam`}</button>` : `<span class="chip on">${club.length ? 'Todos já têm o deste mês' : 'Nenhum assinante em dia'}</span>`}</div></div>
        <details class="boxfid" id="vNovo" ${criado ? 'open' : ''}><summary>Criar um voucher com código e desconto seus</summary>
          <form class="ed" id="fNovo"><label class="full">Quem vai dar<select name="padrinho"><option value="">Eu mesmo, pela barbearia</option>${club.map(c => { const n = recebeu(d, c.id) >= g.limite_mes; return `<option value="${E.esc(c.id)}" ${n ? 'disabled' : ''}>${E.esc(c.nome)}${n ? ' (já recebeu neste mês)' : ''}</option>`; }).join('')}</select></label>
            <label>Código<input name="codigo" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Vazio: o site cria"></label>
            <label>Anotação sua<input name="para" maxlength="60" autocomplete="off" placeholder="Ex.: para o Marcos"></label>
            ${campos(g)}
            <label class="chk full" id="lNovo"><input name="so_novo" type="checkbox" checked> Só para quem nunca cortou na Enyto</label>
            <div class="acts full"><button class="btn sm" type="submit">Criar voucher</button></div></form></details>
        <div class="kpis">${kpi(vivos.filter(v => v.status === 'aberto').length, 'para dar')}${kpi(vivos.filter(v => v.status === 'ativado').length, 'guardados')}${kpi(usados.length, 'usados')}</div>
        <div class="lista">${vivos.concat(usados).map(linha).join('') || '<p class="vazio">Nenhum voucher ainda.</p>'}</div>
        ${fim.length ? `<details class="boxfid" id="vFim" style="margin-top:14px" ${fim.some(v => v.id === abre) ? 'open' : ''}><summary>Vencidos e cancelados: ${fim.length}</summary><div class="lista" style="margin-top:10px">${fim.map(linha).join('')}</div></details>` : ''}
        <details class="boxfid" id="vRegras" style="margin-top:22px"><summary>Regras dos próximos vouchers</summary><form class="ed" id="fRegras">${campos(g)}
          <label>Por assinante, por mês<input name="limite" type="number" inputmode="numeric" min="0" max="20" required value="${g.limite_mes}"></label>
          <label>Validade (dias)<input name="validade" type="number" inputmode="numeric" min="1" max="90" required value="${g.validade_dias}"></label>
          <div class="full"><span class="mute">Dias em que o voucher vale</span><div class="acts">${L.DIAS.map(x => `<label class="chk"><input type="checkbox" name="dia" value="${x.v}" ${g.dias.includes(x.v) ? 'checked' : ''}> ${x.n}</label>`).join('')}</div></div>
          <span class="mute full">Os vouchers já criados não mudam. Para mudar um deles, abra e toque em Editar.</span>
          <div class="acts full"><button class="btn sm" type="submit">Salvar regras</button></div></form></details>`;
    }
    async function mexer(b, fn, msg) {
      b.disabled = true;
      try { const r = await fn(); modo = null; await ctx.mudou(); ctx.toast(msg(r)); }
      catch (e) { if (b.isConnected) b.disabled = false; ctx.toast(e.message); }
    }
    const foco = id => { const x = document.getElementById('v-' + id); if (x) { x.scrollIntoView({ block: 'center' }); x.querySelector('.linha').focus({ preventScroll: true }); } };
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      const a = b.dataset.v, v = d.lista.find(x => String(x.id) === b.dataset.id);
      if (a === 'mes') return mexer(b, V.doMes, n => n === 1 ? '1 voucher criado' : `${n} vouchers criados`);
      if (a === 'codigo') return V.copiar(v.codigo, ctx.toast);
      if (a === 'convite') return V.copiar(V.convite(v), ctx.toast);
      if (a === 'cancelarSim') return mexer(b, () => V.cancelar(v), () => `${v.codigo} cancelado`);
      if (a === 'abre') { abre = abre === v.id ? null : v.id; modo = null; } else modo = a === 'nao' ? null : a;
      render(); document.querySelector(`#v-${v.id} .linha`).focus({ preventScroll: true });
    });
    el.addEventListener('input', e => {
      const f = e.target.form, c = f && f.querySelector('[data-conta]'); if (!c) return;
      c.innerHTML = conta(ler(f)).h;
      if (e.target.name === 'padrinho') { document.getElementById('lNovo').classList.toggle('hide', !!e.target.value); }
    });
    el.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target, n = ler(f), b = f.querySelector('[type=submit]');
      if (!conta(n).ok) { f.desconto.focus(); return ctx.toast('Confira o desconto'); }
      if (f.id === 'fNovo') return mexer(b, async () => {
        const cod = await V.criar({ ...n, padrinho: f.padrinho.value, para: f.para.value.trim(), codigo: f.codigo.value.trim(), so_novo: !!f.padrinho.value || f.so_novo.checked });
        criado = cod; return cod;
      }, cod => { const v = d && d.lista.find(x => x.codigo === cod); criado = null; if (v) { abre = v.id; render(); foco(v.id); } return `Voucher ${cod} criado`; });
      if (f.id === 'fRegras') {
        const dias = [...f.querySelectorAll('[name=dia]:checked')].map(x => +x.value);
        if (!dias.length) return ctx.toast('Marque pelo menos um dia');
        return mexer(b, () => V.config({ ...n, limite_mes: +f.limite.value, validade_dias: +f.validade.value, dias }), () => 'Regras salvas');
      }
      const v = d.lista.find(x => String(x.id) === f.dataset.edita);
      mexer(b, () => V.mudar(v, { ...n, vence: f.vence.value, para: f.para.value.trim() }), () => `${v.codigo} atualizado`);
    });
    /* ao vivo: não redesenha enquanto o barbeiro escreve ou confirma */
    return novo => {
      const ocupado = modo || [...el.querySelectorAll('#vNovo,#vRegras')].some(x => x.open), igual = JSON.stringify(novo) === JSON.stringify(d);
      d = novo && JSON.parse(JSON.stringify(novo)); if (E.demo && novo) d.lista = novo.lista;
      return { render, ocupado, igual };
    };
  };

  /* ---------- demonstração: as mesmas regras do vouchers.sql ---------- */
  if (!E.demo) return;
  D.voucherCfg = { desconto: 50, em_reais: false, limite_mes: 1, validade_dias: 15, dias: [1, 2, 3, 4] };
  D.vouchers = [];
  const chave = t => String(t || '').normalize('NFD').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const criarDemo = n => {
    const g = D.voucherCfg, p = n.padrinho && D.clientes.find(c => c.id === n.padrinho);
    if (p && recebeu({ lista: D.vouchers }, p.id) >= g.limite_mes) throw new Error(`${p.nome.split(' ')[0]} já recebeu o voucher deste mês`);
    let cod = (n.codigo || '').trim().toUpperCase().replace(/\s+/g, '-');
    if (cod && chave(cod).length < 4) throw new Error('O código precisa ter de 4 a 24 letras ou números');
    if (cod && D.vouchers.some(v => chave(v.codigo) === chave(cod))) throw new Error('Este código já existe. Escolha outro');
    const LT = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    if (!cod) cod = `${p ? chave(p.nome.split(' ')[0]).slice(0, 12) : 'ENYTO'}-${Array.from({ length: 4 }, () => LT[Math.floor(Math.random() * LT.length)]).join('')}`;
    D.vouchers.push({ id: 1 + Math.max(0, ...D.vouchers.map(v => v.id)), codigo: cod, padrinho: n.padrinho || null, para: n.para || null, desconto: n.desconto || g.desconto, em_reais: n.desconto ? !!n.em_reais : g.em_reais,
      dias: [...g.dias], vence: F.soma(F.dia(), g.validade_dias), so_novo: !!n.padrinho || n.so_novo !== false, status: 'aberto', cliente_id: null, uso_id: null, mes: F.dia().slice(0, 7) + '-01' });
    return cod;
  };
  criarDemo({ padrinho: 'd1', codigo: 'RAFAEL-7K3M' });
  criarDemo({ codigo: 'VOLTA-2027', para: 'para o Marcos', desconto: 10, em_reais: true, so_novo: false });
  const cortou = id => D.usos.some(u => u.cliente_id === id), cli = id => D.clientes.find(c => c.id === id);
  const serve = (v, id) => v.cliente_id === id && v.status === 'ativado' && v.vence >= F.dia() && !F.club(cli(id)) && !(v.so_novo && cortou(id));
  const meusDemo = id => {
    const v = D.vouchers.find(x => serve(x, id)), p = v && cli(v.padrinho);
    return { meu: v ? { ...v, de: p ? p.nome.split(' ')[0] : null } : null, dar: D.vouchers.filter(x => x.padrinho === id && x.status !== 'cancelado').map(x => ({ ...x, status: V.situacao(x) })).reverse(), carimbo: D.fidelidade.ligado };
  };
  const ativarDemo = (codigo, id) => {
    const v = D.vouchers.find(x => chave(x.codigo) === chave(codigo));
    if (!v) return 'Não encontramos este código. Confira as letras e os números.';
    if (v.cliente_id === id && v.status === 'ativado') return '';
    if (v.status === 'cancelado') return 'Este voucher foi cancelado pela barbearia.';
    if (v.status !== 'aberto') return 'Este voucher já foi usado. Cada código vale uma vez.';
    if (v.vence < F.dia()) return `Este voucher venceu em ${F.dm(v.vence)}.`;
    if (v.padrinho === id) return 'Este voucher é para você dar a um amigo.';
    if (F.club(cli(id))) return 'Você já é assinante do Enyto Club, e o voucher é para quem ainda não é.';
    if (v.so_novo && cortou(id)) return 'Este voucher é só para a primeira vez na Enyto, e você já é cliente da casa.';
    if (D.vouchers.some(x => serve(x, id))) return 'Você já tem um voucher ativo. Use esse primeiro.';
    v.status = 'ativado'; v.cliente_id = id; return '';
  };
  /* o que o banco faz sozinho: põe o desconto na fila, gasta o voucher na visita e devolve se desfizer */
  const naFila = () => D.presencas.concat(D.futuras).filter(p => p.cliente_id && p.status === 'confirmado' && (p.voucher_id || p.valor == null)).forEach(p => {
    const v = p.servico && D.vouchers.find(x => serve(x, p.cliente_id) && V.vale(x, p.dia || F.dia()));
    if (v) Object.assign(p, { voucher_id: v.id, descricao: `${F.SERV[p.servico]} com voucher`, valor: V.preco(v, p.servico) });
    else if (p.voucher_id) Object.assign(p, { voucher_id: null, descricao: null, valor: null });
  });
  ['estado', 'painel', 'agenda'].forEach(k => { const antes = F[k]; F[k] = (...a) => { naFila(); return antes(...a); }; });
  const usa = E.demoUso, desfaz = E.demoDesfazer;
  E.demoUso = u => { if (/ com voucher( |$)/.test(u.servico)) { const v = D.vouchers.find(x => serve(x, u.cliente_id)); if (v) Object.assign(v, { status: 'usado', uso_id: u.id }); } usa(u); };
  E.demoDesfazer = u => { const v = D.vouchers.find(x => x.uso_id === u.id && x.status === 'usado'); if (v) Object.assign(v, { status: 'ativado', uso_id: null }); desfaz(u); };
})();
