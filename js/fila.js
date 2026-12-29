/* Fila online: conversa com o banco e calcula a espera. Usado por cliente.html e admin.html */
(function () {
  const E = window.EnytoApp, F = E.fila = {};
  const pad = n => String(n).padStart(2, '0');
  F.SERV = { corte: 'Corte', combo: 'Corte + barba', barba: 'Barba' };
  F.PRECO = { corte: 'R$ 40', combo: 'R$ 50', barba: 'R$ 25' };
  F.VALOR = { corte: 40, combo: 50, barba: 25 };
  F.reais = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 });
  /* combinado = preço acertado com um cliente, que pode valer para mais de uma pessoa */
  F.gente = l => l.reduce((s, p) => s + (p.pessoas || 1), 0);
  F.oQue = p => p.descricao || F.SERV[p.servico] || 'Atendimento';
  F.COROA = '\u00a0<span class="coroa" role="img" aria-label="Assinante Enyto Club" title="Assinante Enyto Club">👑</span>';
  /* pago_ate = dia do próximo vencimento. Vazio = pagamento ainda não controlado: conta como em dia */
  F.TOLERA = 5;                      // dias de tolerância, igual a eh_club() no banco
  F.iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  F.soma = (iso, n) => { const [a, m, d] = iso.split('-').map(Number); return F.iso(new Date(a, m - 1, d + n)); };
  F.proximo = (inicio, apos) => F.iso(E.ciclo(inicio, new Date(apos + 'T12:00')).ate);
  F.situacao = c => !c || !c.plano || !c.inicio ? 'avulso' : !c.ativo ? 'pausada' : !c.pago_ate || F.dia() < c.pago_ate ? 'ok' : F.dia() <= F.soma(c.pago_ate, F.TOLERA) ? 'aberta' : 'suspensa';
  F.club = c => ['ok', 'aberta'].includes(F.situacao(c));
  F.senha = n => n ? String(n).padStart(3, '0') : '';
  F.ABRE = 20;                       // atendimento a partir das 20h

  /* a noite vai até as 4h, igual a dia_da_fila() no banco */
  F.dia = () => { const d = new Date(Date.now() - 4 * 36e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  F.antesDeAbrir = () => { const h = new Date().getHours(); return h >= 4 && h < F.ABRE; };
  /* até que horas quem reservou confirma. Sem o confirmar.sql, vale a hora de abrir */
  F.prazo = cfg => { const [h, m] = (cfg.confirmar_ate || `${F.ABRE}:00`).split(':'); return `${+h}h${m === '00' ? '' : m}`; };
  F.antesDoPrazo = cfg => { const d = new Date(), [h, m] = (cfg.confirmar_ate || `${F.ABRE}:00`).split(':'); return d.getHours() >= 4 && d.getHours() * 60 + d.getMinutes() < +h * 60 + +m; };
  const deHoje = t => t && F.iso(new Date(new Date(t) - 4 * 36e5)) === F.dia() ? new Date(t) : null;
  /* o barbeiro tocou em "Barbearia aberta" nesta noite: a hora em que abriu, ou null */
  F.abriu = cfg => deHoje(cfg && cfg.aberta_em);
  /* minutos que faltam para a fila fechar: 0 = já fechou, null = sem contagem */
  F.fechaEm = cfg => { const t = deHoje(cfg && cfg.fecha_em); return t ? Math.max(0, Math.ceil((t - Date.now()) / 6e4)) : null; };
  /* passou da hora sem confirmar: perde o lugar, igual a fila_agora() no banco */
  F.vale = (p, cfg) => p.aceito !== false || !cfg.confirmar_no_dia || F.antesDoPrazo(cfg);
  const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  F.semana = iso => SEM[new Date(iso + 'T12:00').getDay()];
  F.dm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  F.junta = l => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`;
  /* noites fechadas com a mesma mensagem viram uma linha só */
  F.avisos = ns => {
    const g = new Map();
    ns.filter(n => n.mensagem).forEach(n => g.set(n.mensagem, [...(g.get(n.mensagem) || []), F.dm(n.dia)]));
    return [...g].map(([texto, datas]) => ({ datas: datas.every(d => texto.includes(d)) ? '' : F.junta(datas) + ':', texto }));   // a mensagem já diz as datas
  };
  F.pessoas = n => n === 1 ? '1 pessoa' : `${n} pessoas`;
  F.minTxt = n => n === 1 ? '1 minuto' : `${n} minutos`;   // contagem exata, sem arredondar
  F.dur = m => { m = Math.ceil(m / 5) * 5; return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? pad(m % 60) : ''}`; };

  /* minutos até chegar a vez: resto de quem está na cadeira + quem está na frente */
  F.minutos = (cfg, cadeira, frente) => {
    const t = p => p.minutos || cfg['min_' + p.servico] || cfg.min_corte;
    const resto = cadeira ? Math.max(3, t(cadeira) - Math.max(0, Math.floor((Date.now() - new Date(cadeira.desde)) / 6e4))) : 0;
    return resto + frente.reduce((s, p) => s + t(p), 0);
  };
  /* antes das 20h mostra o horário previsto; depois, quanto falta */
  F.previsao = (min, temCadeira, cfg) => {
    if (F.antesDeAbrir() && !temCadeira && !F.abriu(cfg)) { const h = F.ABRE * 60 + Math.ceil(min / 5) * 5; return { v: `${pad(Math.floor(h / 60) % 24)}h${h % 60 ? pad(h % 60) : ''}`, t: 'horário previsto' }; }
    const h = new Date(Math.ceil((Date.now() + min * 6e4) / 3e5) * 3e5);
    return { v: min ? `${F.dur(min)}, às ${h.getHours()}h${h.getMinutes() ? pad(h.getMinutes()) : ''}` : 'agora', t: 'espera aproximada' };
  };

  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  const D = E.demoDB;

  if (E.demo) {
    D.config = { min_corte: 30, min_combo: 30, min_barba: 30, fechada_dia: null };
    D.combinados = [{ cliente_id: 'd4', descricao: 'Corte dos gêmeos', servico: 'corte', pessoas: 2, valor: 60, minutos: 30 }];
    D.clientes.forEach((c, i) => { c.nascimento = ['1994-03-12', '1990-07-25', '1988-11-03', '1999-01-18'][i]; });
    D.pagamentos = [{ id: 1, cliente_id: 'd4', tipo: 'combo', valor: 50, status: 'aberto', criado_em: new Date(Date.now() - 40 * 6e4).toISOString() }];
    D.clientes.forEach(c => { c.pago_ate = c.inicio ? F.proximo(c.inicio, F.dia()) : null; });
    D.senha = 3;
    Object.assign(D.config, { confirmar_no_dia: true, confirmar_ate: '18:00', aberta_em: null, fecha_em: null, antecedencia: 15, mostrar_senha: false });
    const util = Array.from({ length: 15 }, (_, i) => F.soma(F.dia(), i + 1)).filter(d => !['sáb', 'dom'].includes(F.semana(d)));
    D.noites = [{ dia: util[2], situacao: 'folga', mensagem: 'Fechado devido ao feriado' }];
    D.futuras = [
      { id: 201, dia: util[0], senha: 1, ordem: 1, cliente_id: 'd3', servico: 'corte', status: 'confirmado', aceito: false },
      { id: 202, dia: util[5], senha: 1, ordem: 1, cliente_id: 'd2', servico: 'corte', status: 'confirmado', aceito: false },
      { id: 203, dia: util[5], senha: 2, ordem: 2, cliente_id: 'd4', servico: 'corte', descricao: 'Corte dos gêmeos', pessoas: 2, valor: 60, minutos: 30, status: 'confirmado', aceito: false }
    ];
    D.presencas = [
      { id: 101, senha: 1, ordem: 101, cliente_id: 'd4', servico: 'combo', status: 'confirmado', aceito: true, chamado_em: new Date(Date.now() - 22 * 6e4).toISOString(), criado_em: new Date(Date.now() - 3 * 36e5).toISOString() },
      { id: 102, senha: 2, ordem: 102, cliente_id: 'd2', servico: 'corte', status: 'confirmado', aceito: true, chamado_em: null, criado_em: new Date(Date.now() - 2 * 36e5).toISOString() },
      { id: 103, senha: 3, ordem: 103, cliente_id: null, nome: 'Marcos', servico: 'corte', status: 'confirmado', aceito: true, chamado_em: null, criado_em: new Date(Date.now() - 36e5).toISOString() }
    ];
    [...D.presencas, ...D.futuras].forEach(p => { p.acompanha = null; });
  }
  const EU = 'd1';
  /* demonstração: a mesma regra de fila_ordem() no banco */
  const clubDemo = p => F.club(D.clientes.find(x => x.id === p.cliente_id));
  const porDemo = novo => {
    if (novo.cliente_id) D.presencas = D.presencas.filter(p => p.cliente_id !== novo.cliente_id);
    const l = F.esperando(D.presencas), p = { id: Date.now(), acompanha: null, senha: ++D.senha, aceito: true, status: 'confirmado', chamado_em: null, criado_em: new Date().toISOString(), ...novo };
    l.push(p); l.forEach((x, i) => { x.ordem = i; });
    D.presencas.push(p);
  };
  const ordem = (a, b) => a.ordem - b.ordem || a.id - b.id;
  F.esperando = l => l.filter(p => p.status === 'confirmado' && !p.chamado_em).sort(ordem);
  F.naCadeira = l => l.find(p => p.status === 'confirmado' && p.chamado_em) || null;

  let semCombinado = false;
  const falta = e => !!e && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code);

  /* ---------- combinados ---------- */
  /* null = o banco ainda não tem combinados */
  F.combinados = async () => {
    if (E.demo) return D.combinados;
    const r = await E.sb.from('combinados').select('*');
    return falta(r.error) ? null : ok(r);
  };
  F.salvarCombinado = async c => {
    if (!E.demo) return ok(await E.sb.from('combinados').upsert(c));
    D.combinados = [...D.combinados.filter(x => x.cliente_id !== c.cliente_id), c];
    D.presencas.filter(p => p.cliente_id === c.cliente_id && p.status === 'confirmado' && p.valor != null).forEach(p => Object.assign(p, c));
  };
  F.tirarCombinado = async id => {
    if (!E.demo) return ok(await E.sb.from('combinados').delete().eq('cliente_id', id));
    D.combinados = D.combinados.filter(x => x.cliente_id !== id);
  };
  /* sem id: o próprio cliente; com id: o barbeiro pondo o cliente na fila */
  F.entrarCombinado = async id => {
    if (!E.demo) return ok(await E.sb.rpc('entrar_combinado', id ? { p_cliente: id } : {}));
    porDemo({ ...D.combinados.find(x => x.cliente_id === (id || EU)) });
  };

  /* e-mail de cada cliente { id: email }; null = o banco ainda não tem a função */
  F.emails = async () => {
    if (E.demo) return Object.fromEntries(D.clientes.map(c => [c.id, c.email]));
    const r = await E.sb.rpc('emails_dos_clientes');
    return falta(r.error) ? null : Object.fromEntries(ok(r).map(x => [x.id, x.email]));
  };
  F.salvarDados = async (id, dados) => {
    if (E.demo) Object.assign(D.clientes.find(c => c.id === id), dados);
    else ok(await E.sb.from('clientes').update(dados).eq('id', id));
  };
  F.linkSenha = async email => {
    if (E.demo) return;
    ok(await E.sb.auth.resetPasswordForEmail(email, { redirectTo: new URL('cliente.html', location.href).href }));
  };

  /* ---------- cadastro e pagamentos ---------- */
  /* WhatsApp: DDD + 9 números, 11 no total. Aceita colado com +55 ou com 0 na frente */
  F.telNum = t => { let n = String(t || '').replace(/\D/g, ''); if (/^\s*\+\s*55/.test(t) || (n.startsWith('55') && n.length > 11)) n = n.slice(2); return n.replace(/^0+/, ''); };
  F.telOk = t => /^[1-9]{2}9\d{8}$/.test(F.telNum(t));
  F.telFmt = t => { const n = F.telNum(t); return n.length < 3 ? n && '(' + n : `(${n.slice(0, 2)}) ${n.length > 7 ? n.slice(2, 7) + '-' + n.slice(7) : n.slice(2)}`; };
  F.telErro = t => {
    const n = F.telNum(t), q = 11 - n.length, num = k => k === 1 ? '1 número' : `${k} números`;
    if (!n) return 'Digite o WhatsApp com DDD.';
    if (n.length > 2 && n[2] !== '9') return 'Depois do DDD, o WhatsApp começa com 9.';
    if (q) return q > 0 ? `${q === 1 ? 'Falta' : 'Faltam'} ${num(q)}.` : `${q === -1 ? 'Sobrou' : 'Sobraram'} ${num(-q)}.`;
    return F.telOk(t) ? '' : 'Confira o DDD.';
  };
  /* número salvo antes desta regra: só pede de novo se estiver claramente incompleto */
  F.telSalvo = t => { const n = F.telNum(t).length; return n === 10 || n === 11; };
  /* formata enquanto digita e diz quantos números faltam */
  document.addEventListener('input', e => {
    const i = e.target; if (i.type !== 'tel') return;
    if (i.selectionStart === i.value.length || F.telNum(i.value).length === 11) {
      const fim = i.selectionStart === i.value.length, novo = F.telFmt(i.value);
      if (novo !== i.value && (fim || !e.inputType || e.inputType.startsWith('insertFromPaste'))) i.value = novo;
    }
    let d = i.parentElement.querySelector('.dica');
    if (!d) { d = document.createElement('small'); d.className = 'dica'; d.setAttribute('aria-live', 'polite'); i.after(d); }
    d.textContent = i.value ? F.telErro(i.value) || '✓ Número completo' : ''; d.classList.toggle('ok', F.telOk(i.value));
  });
  document.addEventListener('focusout', e => { if (e.target.type === 'tel' && F.telOk(e.target.value)) e.target.value = F.telFmt(e.target.value); });
  F.nascOk = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= '1900-01-01' && d <= E.hojeISO();
  F.completar = async (telefone, nascimento) => {
    if (E.demo) return void Object.assign(D.clientes[0], { telefone, nascimento });
    ok(await E.sb.rpc('completar_cadastro', { p_telefone: telefone, p_nascimento: nascimento }));
  };
  F.PAGAR = {
    corte: { nome: 'Corte avulso', valor: 40, link: 'pagamentoAvulsoCorte' },
    combo: { nome: 'Corte + barba avulso', valor: 50, link: 'pagamentoAvulsoCombo' },
    barba: { nome: 'Barba avulsa', valor: 25, link: 'pagamentoAvulsoBarba' },
    plano_corte: { nome: 'Plano Corte', valor: 120, link: 'pagamentoCorte', plano: true },
    plano_combo: { nome: 'Plano Combo', valor: 150, link: 'pagamentoCombo', plano: true }
  };
  /* null = o banco ainda não tem pagamentos. Sem id: os de todos (painel) */
  F.pagamentos = async id => {
    if (E.demo) return D.pagamentos.filter(g => !id || g.cliente_id === id);
    const desde = new Date(Date.now() - 60 * 864e5).toISOString();
    let q = E.sb.from('pagamentos').select('*').gte('criado_em', desde).order('criado_em');
    if (id) q = q.eq('cliente_id', id);
    const r = await q;
    return falta(r.error) ? null : ok(r);
  };
  F.pagar = async tipo => {
    if (E.demo) { D.pagamentos = D.pagamentos.filter(g => !(g.cliente_id === EU && g.tipo === tipo && g.status === 'aberto')); D.pagamentos.push({ id: Date.now(), cliente_id: EU, tipo, valor: F.PAGAR[tipo].valor, status: 'aberto', criado_em: new Date().toISOString() }); return; }
    const r = await E.sb.rpc('iniciar_pagamento', { p_tipo: tipo });
    if (!falta(r.error)) ok(r);
  };
  /* depois do atendimento: o cliente diz como pagou a visita e o barbeiro confere. O valor continua sendo o da visita.
     null = o pago.sql ainda não rodou */
  F.pagosDitos = async () => {
    if (E.demo) return D.usos.filter(u => u.pago_como && u.pago_ok == null);
    const r = await E.sb.from('usos').select('*').not('pago_como', 'is', null).is('pago_ok', null).order('data');
    return r.error && r.error.code === '42703' ? null : ok(r);
  };
  F.informarPago = async (ids, como) => {
    if (!E.demo) return ok(await E.sb.rpc('informar_pago', { p_usos: ids, p_como: como }));
    D.usos.filter(u => ids.includes(u.id)).forEach(u => Object.assign(u, { pago_como: como, pago_ok: null }));
  };
  F.conferirPago = async (ids, sim) => {
    if (!E.demo) return ok(await E.sb.rpc('conferir_pago', { p_usos: ids, p_ok: sim }));
    D.usos.filter(u => ids.includes(u.id)).forEach(u => { u.pago_ok = sim; });
  };
  F.conferir = async (g, pago, data) => {
    if (!E.demo) return ok(await E.sb.rpc('conferir_pagamento', { p_id: g.id, p_pago: pago, p_data: data || null }));
    Object.assign(g, { status: pago ? 'pago' : 'cancelado', pago_em: pago ? data : null });
    const c = D.clientes.find(x => x.id === g.cliente_id), pl = g.tipo.slice(6);
    if (pago && F.PAGAR[g.tipo].plano) F.renovarDemo(c, pl, data);
  };
  /* demonstração: o mesmo que renovar_plano() no banco */
  F.renovarDemo = (c, pl, data) => {
    if (!(c.ativo && c.plano === pl && c.inicio)) Object.assign(c, { inicio: data, plano: pl, ativo: true, pago_ate: F.proximo(data, data) });
    else if (!c.pago_ate) c.pago_ate = F.proximo(c.inicio, data);
    else if (c.pago_ate <= F.soma(F.dia(), 7)) c.pago_ate = F.proximo(c.inicio, c.pago_ate);
  };

  /* ---------- cliente ---------- */
  /* mensagens das noites fechadas entram no estado da fila. Sem o avisos.sql, fica o aviso padrão */
  let semAviso = false;
  F.estado = async () => {
    const [st, fechadas] = await Promise.all([filaAgora(), mensagens()]);
    const msg = d => (fechadas.find(n => n.dia === d) || {}).mensagem || '';
    st.mensagem = msg(F.dia());
    [...(st.noites || []), ...(st.reservas || [])].forEach(n => { n.mensagem = msg(n.dia); });
    return st;
  };
  const mensagens = async () => {
    if (E.demo) return D.noites;
    if (semAviso) return [];
    const r = await E.sb.rpc('noites_fechadas');
    if (falta(r.error)) semAviso = true;
    return r.data || [];
  };
  /* a senha do dia existe sempre; o barbeiro escolhe no painel se ela aparece. Sem a coluna (preferencia.sql), fica escondida.
     min_barba vazio = o barba.sql ainda não rodou, e o serviço não aparece */
  F.extras = async () => {
    if (E.demo) return { mostrar_senha: D.config.mostrar_senha, min_barba: D.config.min_barba };
    return (await E.sb.from('fila_config').select('mostrar_senha, min_barba').eq('id', 1).maybeSingle()).data || {};
  };
  const filaAgora = async () => {
    if (!E.demo) {
      if (!semCombinado) {
        const r = await E.sb.rpc('fila_agora');
        if (!falta(r.error)) return ok(r);
        semCombinado = true;              // clientes.sql ainda não rodou: a fila funciona sem ele
      }
      return ok(await E.sb.rpc('fila_hoje'));
    }
    const c = F.naCadeira(D.presencas), eu = D.presencas.find(p => p.cliente_id === EU);
    return { dia_util: true, ...D.config, aberta: D.config.fechada_dia !== F.dia() && F.fechaEm(D.config) !== 0,
      cadeira: c && { servico: c.servico, senha: c.senha, pessoas: c.pessoas, minutos: c.minutos, desde: c.chamado_em, club: clubDemo(c) },
      fila: F.esperando(D.presencas).map(p => ({ servico: p.servico, senha: p.senha, pessoas: p.pessoas, minutos: p.minutos, eu: p.cliente_id === EU, club: clubDemo(p) })),
      entrada: F.esperando(D.presencas).length,
      combinado: D.combinados.find(x => x.cliente_id === EU) || null,
      folga: false,
      noites: Array.from({ length: D.config.antecedencia }, (_, i) => F.soma(F.dia(), i + 1)).filter(d => !['sáb', 'dom'].includes(F.semana(d)))
        .map(d => ({ dia: d, situacao: (D.noites.find(n => n.dia === d) || {}).situacao || null, pessoas: F.gente(D.futuras.filter(p => p.dia === d)) })),
      reservas: D.futuras.filter(p => p.cliente_id === EU).map(p => ({ ...p, frente: F.gente(D.futuras.filter(o => o.dia === p.dia && o.ordem < p.ordem)) })),
      eu: eu ? { aceito: eu.aceito, status: eu.status, servico: eu.servico, senha: eu.senha, descricao: eu.descricao, pessoas: eu.pessoas, valor: eu.valor, chamado: !!eu.chamado_em } : null };
  };
  F.entrar = async servico => {
    if (!E.demo) return ok(await E.sb.rpc('entrar_na_fila', { p_servico: servico }));
    porDemo({ cliente_id: EU, servico });
  };
  /* outra noite: 'corte', 'combo', 'barba' ou 'combinado' */
  F.reservar = async (dia, servico) => {
    if (!E.demo) return ok(await E.sb.rpc('reservar_noite', { p_dia: dia, p_servico: servico }));
    noiteDemo(EU, dia, servico, false);
  };
  const noiteDemo = (id, dia, servico, aceito) => {
    const l = D.futuras.filter(p => p.dia === dia).sort(ordem);
    const p = { id: Date.now(), acompanha: null, dia, senha: l.length + 1, cliente_id: id, servico, status: 'confirmado', aceito, ...(servico === 'combinado' ? D.combinados.find(x => x.cliente_id === id) : {}) };
    l.push(p); l.forEach((x, i) => { x.ordem = i; }); D.futuras.push(p);
  };
  F.cancelar = async dia => {
    if (!E.demo) return ok(await E.sb.rpc('cancelar_noite', { p_dia: dia }));
    D.futuras = D.futuras.filter(p => !(p.dia === dia && F.grupo(p) === EU));
  };
  F.confirmar = async () => {
    if (!E.demo) return ok(await E.sb.rpc('confirmar_noite'));
    D.presencas.find(p => p.cliente_id === EU).aceito = true;
  };
  F.sair = async () => {
    if (!E.demo) return ok(await E.sb.rpc('sair_da_fila'));
    D.presencas = D.presencas.filter(p => p.cliente_id !== EU && !(p.acompanha === EU && p.status === 'confirmado' && !p.chamado_em));
  };
  /* ---------- mais 1 pessoa: entra logo depois de quem a levou, com o próprio serviço, sempre avulso ---------- */
  F.grupo = p => p.cliente_id || p.acompanha || 'só-' + p.id;
  /* quem este cliente levou: [{ dia, nome, servico, status, chamado, lugar }]. null = o acompanhante.sql ainda não rodou */
  let semJunto = false;
  F.juntos = async () => {
    if (E.demo) return [...D.presencas, ...D.futuras].filter(p => p.acompanha === EU && ['confirmado', 'atendido'].includes(p.status)).map(p => {
      const dia = p.dia || F.dia(), l = p.dia ? D.futuras.filter(x => x.dia === p.dia).sort(ordem) : F.esperando(D.presencas);
      return { dia, nome: p.nome, servico: p.servico, status: p.status, chamado: !!p.chamado_em, lugar: l.indexOf(p) + 1 || null };
    });
    if (semJunto) return null;
    const r = await E.sb.rpc('meus_acompanhantes');
    if (falta(r.error)) { semJunto = true; return null; }
    return ok(r);
  };
  /* sem cliente: o próprio cliente inclui; com cliente: o barbeiro */
  F.incluir = async (dia, nome, servico, cliente) => {
    if (!E.demo) return ok(await E.sb.rpc('acompanhante_por', { p_dia: dia, p_nome: nome, p_servico: servico, ...(cliente ? { p_cliente: cliente } : {}) }));
    const hoje = dia === F.dia(), dono = cliente || EU, l = hoje ? F.esperando(D.presencas) : D.futuras.filter(x => x.dia === dia).sort(ordem);
    const p = { id: Date.now() + 1, senha: hoje ? ++D.senha : l.length + 1, cliente_id: null, acompanha: dono, nome, servico, status: 'confirmado', aceito: hoje || !!cliente, chamado_em: null, criado_em: new Date().toISOString(), ...(hoje ? {} : { dia }) };
    const i = l.findIndex(x => x.cliente_id === dono); l.splice(i < 0 ? l.length : i + 1, 0, p); l.forEach((x, n) => { x.ordem = n; });
    (hoje ? D.presencas : D.futuras).push(p);
  };
  F.tirarJunto = async dia => {
    if (!E.demo) return ok(await E.sb.rpc('acompanhante_tirar', { p_dia: dia }));
    D.presencas = D.presencas.filter(p => !(dia === F.dia() && p.acompanha === EU && p.status === 'confirmado' && !p.chamado_em));
    D.futuras = D.futuras.filter(p => !(p.dia === dia && p.acompanha === EU));
  };

  /* ---------- barbeiro ---------- */
  F.painel = async () => {
    if (E.demo) return { lista: D.presencas, config: D.config };
    const [l, c] = await Promise.all([
      E.sb.from('presencas').select('*').eq('dia', F.dia()).order('ordem'),
      E.sb.from('fila_config').select('*').eq('id', 1).single()
    ]);
    return { lista: ok(l), config: ok(c) };
  };
  /* próximas noites: quem já está na lista e as datas fechadas. null = o banco ainda não tem (datas.sql) */
  F.agenda = async () => {
    if (E.demo) return { noites: D.noites, futuras: D.futuras, mensagens: true };
    const [n, p] = await Promise.all([
      E.sb.from('noites').select('*').gte('dia', F.dia()).order('dia'),
      E.sb.from('presencas').select('*').gt('dia', F.dia()).eq('status', 'confirmado').order('ordem')
    ]);
    return falta(n.error) ? null : { noites: ok(n), futuras: ok(p), mensagens: !semAviso && !falta((await E.sb.rpc('noites_fechadas')).error) };
  };
  /* situacao: 'folga', 'lotada' ou null para abrir de novo */
  F.fecharNoite = (dia, situacao) => F.fecharNoites([dia], situacao);
  /* mensagem: undefined não mexe nela; '' volta ao aviso padrão */
  F.fecharNoites = async (dias, situacao, mensagem) => {
    const linhas = dias.map(dia => ({ dia, situacao, ...(mensagem === undefined ? {} : { mensagem: mensagem.trim() || null }) }));
    if (E.demo) { D.noites = D.noites.filter(n => !dias.includes(n.dia)); if (situacao) D.noites.push(...linhas); D.noites.sort((a, b) => a.dia.localeCompare(b.dia)); return; }
    ok(await (situacao ? E.sb.from('noites').upsert(linhas) : E.sb.from('noites').delete().in('dia', dias)));
  };
  /* o barbeiro põe o cliente na lista de outra noite, já confirmado */
  F.marcarNoite = async (id, dia, servico) => {
    if (E.demo) noiteDemo(id, dia, servico, true);
    else ok(await E.sb.rpc('marcar_noite', { p_cliente: id, p_dia: dia, p_servico: servico }));
  };
  F.tirarNoite = async p => {
    if (E.demo) D.futuras = D.futuras.filter(x => x !== p);
    else ok(await E.sb.from('presencas').update({ status: 'recusado' }).eq('id', p.id));
  };
  F.chamar = async () => {
    if (!E.demo) return ok(await E.sb.rpc('fila_chamar'));
    if (F.naCadeira(D.presencas)) return;
    const p = F.esperando(D.presencas).find(x => x.aceito || !D.config.confirmar_no_dia); if (p) p.chamado_em = new Date().toISOString();
  };
  /* só encerra: a cadeira fica livre até o barbeiro chamar. fila_concluir() no banco chamaria o próximo sozinho */
  F.concluir = async (p, resultado, tipo, servico) => {
    const dono = p.cliente_id || p.acompanha, uso = { cliente_id: dono, tipo, servico, ...(p.acompanha ? { pessoa: p.nome } : {}) };   // a visita do acompanhante fica no histórico de quem o levou
    if (E.demo) {
      p.status = resultado;
      if (resultado === 'atendido' && dono && tipo) E.demoUso({ id: D.seq++, ...uso, data: new Date().toISOString() });
      if (resultado === 'faltou' && p.cliente_id) D.presencas.filter(x => x.acompanha === p.cliente_id && x.status === 'confirmado').forEach(x => { x.status = 'faltou'; });
      return;
    }
    const era = ok(await E.sb.from('presencas').update({ status: resultado }).eq('id', p.id).eq('status', 'confirmado').select('id'));
    if (!era.length || resultado !== 'atendido' || !dono || !tipo) return;   // já finalizado (toque duplo), falta, sem cadastro ou sem cobrar
    const eu = (await E.sb.auth.getSession()).data.session;
    const r = await E.sb.from('usos').insert({ ...uso, registrado_por: eu && eu.user.id });
    if (!r.error) return;
    const v = await E.sb.from('presencas').update({ status: 'confirmado' }).eq('id', p.id);   // não registrou: volta para a cadeira
    throw new Error(r.error.message + (v.error ? '. A visita não foi registrada: use o botão Avulso ou Dar baixa na linha do cliente' : ''));
  };
  /* chama uma pessoa da fila, mesmo que não seja a primeira */
  F.chamarEste = p => F.mudar(p, { chamado_em: new Date().toISOString(), aceito: true });
  /* foi chamado e ainda não chegou: volta para a fila logo depois do próximo que já pode ser chamado */
  F.devolver = async (p, fila, cfg) => {
    const junto = fila.filter(x => F.grupo(x) === F.grupo(p)), l = fila.filter(x => !junto.includes(x));   // quem veio junto também não chegou: vai atrás
    let i = l.findIndex(x => x.aceito !== false || !cfg.confirmar_no_dia);
    while (i >= 0 && l[i + 1] && F.grupo(l[i + 1]) === F.grupo(l[i])) i++;   // não separa o próximo de quem ele trouxe
    const a = l[i], b = l[i + 1], passo = a ? (b ? b.ordem - a.ordem : 2) / (junto.length + 2) : 0;
    await F.mudar(p, { chamado_em: null, ...(a ? { ordem: a.ordem + passo } : {}) });
    if (a) for (const [n, x] of junto.entries()) await F.mudar(x, { ordem: a.ordem + passo * (n + 2) });
  };
  F.subir = async p => {
    if (!E.demo) return ok(await E.sb.rpc('fila_subir', { p_id: p.id }));
    const l = F.esperando(D.presencas), i = l.indexOf(p);
    if (i < 1) return;
    const o = l[i - 1], meu = F.grupo(p), dele = F.grupo(o);
    if (meu === dele) { [o.ordem, p.ordem] = [p.ordem, o.ordem]; return; }
    const g = l.filter(x => [meu, dele].includes(F.grupo(x))), vagas = g.map(x => x.ordem);
    [...g.filter(x => F.grupo(x) === meu), ...g.filter(x => F.grupo(x) === dele)].forEach((x, n) => { x.ordem = vagas[n]; if (F.grupo(x) === meu && o.fixo) x.fixo = true; });
  };
  /* o assinante passa quem espera, menos quem o barbeiro já adiantou (fixo). Precisa do preferencia.sql */
  F.podePreferir = (l, p) => l.slice(0, l.indexOf(p)).some(x => !x.fixo);
  F.preferir = async p => {
    if (!E.demo) return ok(await E.sb.rpc('fila_preferir', { p_id: p.id }));
    const junto = F.esperando(D.presencas).filter(x => x !== p && F.grupo(x) === F.grupo(p)), l = F.esperando(D.presencas).filter(x => x !== p && !junto.includes(x)), n = l.reduce((k, x, i) => x.fixo && x.ordem < p.ordem ? i + 1 : k, 0);
    [p, ...junto].forEach(x => { x.fixo = true; }); l.splice(n, 0, p, ...junto); l.forEach((x, i) => { x.ordem = i; });
  };
  F.mudar = async (p, dados) => {
    if (E.demo) Object.assign(p, dados);
    else ok(await E.sb.from('presencas').update(dados).eq('id', p.id));
  };
  /* quem = { cliente_id } ou { nome } (chegou sem cadastro) */
  F.colocar = async (quem, servico) => {
    const novo = { ...quem, dia: F.dia(), servico, status: 'confirmado', aceito: true, chamado_em: null, criado_em: new Date().toISOString() };
    if (E.demo) return porDemo(novo);
    ok(await (quem.cliente_id ? E.sb.from('presencas').upsert(novo, { onConflict: 'cliente_id,dia' }) : E.sb.from('presencas').insert(novo)));
  };
  F.abrir = async sim => {
    if (E.demo) D.config.aberta_em = sim ? new Date().toISOString() : null;
    else ok(await E.sb.rpc('barbearia_abrir', { p_aberta: sim }));
  };
  F.vaiFechar = async min => {
    if (E.demo) D.config.fecha_em = min ? new Date(Date.now() + min * 6e4).toISOString() : null;
    else ok(await E.sb.rpc('barbearia_fechar', { p_minutos: min }));
  };
  F.config = async dados => {
    if (E.demo) Object.assign(D.config, dados);
    else ok(await E.sb.from('fila_config').update(dados).eq('id', 1));
  };

  /* chama fn quando a fila anda: na hora pelo Supabase, e a cada 15 s como garantia.
     Devolve uma função que para de ouvir. */
  F.aoVivo = fn => {
    let fila = Promise.resolve(), espera = false;
    const vai = () => { if (espera) return; espera = true; fila = fila.then(() => { espera = false; return fn(); }).catch(() => {}); };
    const t = setInterval(() => { if (!document.hidden) vai(); }, 15000);
    const volta = () => { if (!document.hidden) vai(); };
    document.addEventListener('visibilitychange', volta);
    let canal = null;
    try { if (!E.demo) canal = E.sb.channel('fila').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'fila_config' }, vai).subscribe(); }
    catch (e) { /* celular que não deixa ouvir ao vivo: fica a consulta a cada 15 s */ }
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', volta); if (canal) E.sb.removeChannel(canal); };
  };
})();
