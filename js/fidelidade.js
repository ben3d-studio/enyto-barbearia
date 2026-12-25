/* Cartão fidelidade dos avulsos. Usado por cliente.html e admin.html */
(function () {
  const E = window.EnytoApp, F = E.fila, L = E.fidelidade = {}, D = E.demoDB;
  const NOMES = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta'];
  L.DIAS = NOMES.slice(1).map((n, i) => ({ v: i + 1, n }));
  const mais = (iso, n) => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d + n); };
  const semana = () => mais(F.dia(), 0).getDay();

  L.diasTxt = ds => {
    const d = [...ds].sort(), n = d.map(x => NOMES[x]);
    if (n.length === 1) return `só na ${n[0]}`;
    if (n.length > 2 && d[d.length - 1] - d[0] === d.length - 1) return `de ${n[0]} a ${n[n.length - 1]}`;
    return `${n.slice(0, -1).join(', ')} ou ${n[n.length - 1]}`;
  };

  /* a mesma conta de fidelidade_uso() no banco: só carimbo não gasto e dentro da validade */
  L.estado = (carimbos, cfg, id) => {
    const hoje = mais(F.dia(), 0), v = carimbos
      .filter(c => c.cliente_id === id && !c.premio_id && mais(c.dia, cfg.validade_dias) >= hoje)
      .sort((a, b) => a.dia.localeCompare(b.dia) || a.id - b.id);
    const pronto = v.length >= cfg.meta, ref = v[pronto ? v.length - cfg.meta : 0];
    const ate = ref ? mais(ref.dia, cfg.validade_dias) : null;
    /* o prêmio só vale em alguns dias da semana: conta até o último dia em que ainda dá para usar */
    let usar = pronto ? new Date(ate) : null;
    while (usar && usar >= hoje && !cfg.dias.includes(usar.getDay())) usar.setDate(usar.getDate() - 1);
    if (usar && usar < hoje) usar = null;
    const fim = pronto ? usar : ate;
    return { usar, resta: fim ? Math.round((fim - hoje) / 864e5) : null, total: v.length, n: Math.min(v.length, cfg.meta), sobra: Math.max(0, v.length - cfg.meta), pronto,
      hojeVale: cfg.dias.includes(semana()), ate };
  };
  L.mostra = (cfg, cli, st) => !!(cfg && cfg.ligado && (!F.club(cli) || st.pronto));

  /* contagem de dias até vencer: 0 = hoje é o último dia */
  L.emDias = n => n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
  L.PERTO = 15;                      // a partir daqui a contagem fica em destaque
  L.prazo = st => {
    if (!st.ate) return '';
    const n = st.resta, num = `<b>${n}</b><span>${n === 1 ? 'dia' : 'dias'}</span>`, data = d => `${F.semana(F.iso(d))}, ${E.fmtData(d)}`;
    if (st.pronto && !st.usar) return `<div class="prazo perto"><p>Seu prêmio vence em ${data(st.ate)}, e até lá não tem mais dia de usar. <strong>Fale com o barbeiro.</strong></p></div>`;
    const txt = st.pronto ? n === 0 ? '<strong>Hoje é o último dia</strong> para usar seu prêmio.' : n === 1 ? `<strong>Amanhã é o último dia</strong> para usar seu prêmio (${data(st.usar)}).` : `para usar seu prêmio.<small>O último dia é ${data(st.usar)}.</small>`
      : n === 0 ? '<strong>Seu carimbo mais antigo vence hoje.</strong> Depois de hoje, ele sai do cartão.' : n === 1 ? `<strong>Seu carimbo mais antigo vence amanhã</strong> (${data(st.ate)}).` : `para o seu carimbo mais antigo vencer.<small>Ele vale até ${data(st.ate)}.</small>`;
    return `<div class="prazo ${n <= L.PERTO ? 'perto' : ''}">${n > 1 ? `<div class="n">${num}</div>` : ''}<p>${txt}</p></div>`;
  };

  /* o cartão que o cliente vê */
  L.cartao = (cfg, st) => {
    const falta = cfg.meta - st.n, premio = E.esc(cfg.premio), dias = L.diasTxt(cfg.dias);
    const casas = Array.from({ length: cfg.meta }, (_, i) => i < st.n
      ? `<li class="c" style="--r:${[-9, 6, -4, 10, -7][i % 5]}deg;--d:${i * .09}s"><img src="img/logo.png" alt=""></li>` : `<li>${i + 1}</li>`).join('');
    return `<div class="card fid ${st.pronto ? 'pronto' : ''}"><h2>Cartão fidelidade<b>${st.pronto ? `${premio}: liberado!` : falta === 1 ? `Falta só 1 para ganhar` : `Faltam ${falta} para ganhar`}</b></h2>
      <ol class="casas" style="--m:${cfg.meta > 6 ? Math.ceil(cfg.meta / 2) : cfg.meta}" aria-label="${st.n} de ${cfg.meta} carimbos">${casas}<li class="premio"><span>${st.pronto ? '✓ ' : ''}${premio}</span></li></ol>
      ${L.prazo(st)}
      <p>${st.pronto ? `Use ${dias}. É só avisar o barbeiro.${st.sobra ? ` E você já tem ${st.sobra} ${st.sobra > 1 ? 'carimbos' : 'carimbo'} no próximo cartão.` : ''}`
        : `A cada ${cfg.meta} cortes ou combos avulsos pagos, você ganha: <strong>${premio}</strong>.`}</p>
      <small>1 corte ou combo avulso pago = 1 carimbo. Só barba não ganha carimbo. Cada carimbo vale ${cfg.validade_dias} dias. O prêmio pode ser usado ${dias}.</small></div>`;
  };

  /* linha do cartão na ficha do cliente, no painel */
  L.linha = (cfg, st, id) => {
    const b = (a, t, cls = 'ghost ') => `<button class="btn ${cls}sm" data-a="${a}" data-id="${E.esc(id)}">${t}</button>`;
    return `<div class="fidl"><div class="uso"><b>${st.n}<small>/${cfg.meta}</small></b><div class="dots">${Array.from({ length: cfg.meta }, (_, i) => `<i class="${i < st.n ? 'u' : ''}"></i>`).join('')}</div></div>
      <div class="ren">${st.pronto ? `<strong>Prêmio liberado</strong> ${st.usar ? `até ${E.fmtData(st.usar)}, ${st.resta === 0 ? 'último dia hoje' : `vence ${L.emDias(st.resta)}`}` : `até ${E.fmtData(st.ate)}, sem dia de uso até lá`}${st.hojeVale ? '' : ` · vale ${L.diasTxt(cfg.dias)}`}${st.sobra ? ` · mais ${st.sobra} no próximo cartão` : ''}` : `Cartão fidelidade${st.ate ? ` · carimbo mais antigo vence ${L.emDias(st.resta)}` : ''}`}</div>
      <div class="acts">${st.pronto && st.hojeVale ? b('premio', `Usar prêmio: ${E.esc(cfg.premio)}`, '') : ''}${b('carimbar', 'Pôr 1 carimbo')}${st.total ? b('tirarCarimbo', 'Tirar 1 carimbo') : ''}</div></div>`;
  };

  /* ---------- dados ---------- */
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  if (E.demo) {
    D.fidelidade = { ligado: true, meta: 5, premio: 'Corte grátis', dias: [1, 2, 3], validade_dias: 120 };
    const iso = n => { const d = mais(F.dia(), -n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    D.carimbos = [45, 30, 15].map((n, i) => ({ id: i + 1, cliente_id: 'd4', uso_id: n === 15 ? 0 : null, premio_id: null, dia: iso(n) }));
  }
  /* sem o fidelidade.sql no banco, o cartão só não aparece */
  L.carregar = async id => {
    if (E.demo) return { cfg: D.fidelidade, carimbos: D.carimbos };
    try {
      const cfg = ok(await E.sb.from('fidelidade_config').select('*').eq('id', 1).single());
      let q = E.sb.from('carimbos').select('*').is('premio_id', null).gte('dia', new Date(Date.now() - (cfg.validade_dias + 2) * 864e5).toISOString().slice(0, 10));
      if (id) q = q.eq('cliente_id', id);
      return { cfg, carimbos: ok(await q) };
    } catch (e) { return { cfg: null, carimbos: [] }; }
  };
  L.config = async dados => {
    if (E.demo) Object.assign(D.fidelidade, dados);
    else ok(await E.sb.from('fidelidade_config').update(dados).eq('id', 1));
  };
  const seq = () => 1 + D.carimbos.reduce((m, c) => Math.max(m, c.id), 0);
  L.carimbar = async id => {
    if (E.demo) D.carimbos.push({ id: seq(), cliente_id: id, uso_id: null, premio_id: null, dia: F.dia() });
    else ok(await E.sb.from('carimbos').insert({ cliente_id: id }));
  };
  /* tira o carimbo mais novo que ainda não foi gasto, mesmo que tenha vindo de uma visita */
  L.tirar = async id => {
    if (!E.demo) return ok(await E.sb.rpc('carimbo_tirar', { p_cliente: id }));
    const c = D.carimbos.filter(x => x.cliente_id === id && !x.premio_id).sort((a, b) => a.dia.localeCompare(b.dia) || a.id - b.id).pop();
    if (c) D.carimbos.splice(D.carimbos.indexOf(c), 1);
  };
  L.combinado = u => (D.combinados || []).find(x => x.cliente_id === u.cliente_id && u.servico.startsWith(`${x.descricao} (R$ `));
  L.soBarba = u => (L.combinado(u) || {}).servico === 'barba' || /^Barba( com voucher| \(R\$|$)/.test(u.servico);
  /* combinado para mais de uma pessoa dá um carimbo por pessoa */
  L.quantos = u => (L.combinado(u) || {}).pessoas || 1;

  /* demonstração: o que o banco faz sozinho ao registrar e ao desfazer uma visita */
  E.demoUso = u => {
    const cfg = D.fidelidade;
    if (u.tipo === 'avulso' && cfg.ligado && E.ficha.valor(u) > 0 && !L.soBarba(u) && !F.club(D.clientes.find(c => c.id === u.cliente_id)))
      for (let n = L.quantos(u); n > 0; n--) D.carimbos.push({ id: seq(), cliente_id: u.cliente_id, uso_id: u.id, premio_id: null, dia: F.dia() });
    if (u.tipo === 'premio') D.carimbos.filter(c => c.cliente_id === u.cliente_id && !c.premio_id && mais(c.dia, cfg.validade_dias) >= mais(F.dia(), 0))
      .sort((a, b) => a.dia.localeCompare(b.dia) || a.id - b.id).slice(0, cfg.meta).forEach(c => { c.premio_id = u.id; });
    D.usos.unshift(u);
  };
  E.demoDesfazer = u => {
    D.usos.splice(D.usos.indexOf(u), 1);
    D.carimbos = D.carimbos.filter(c => c.uso_id !== u.id);
    D.carimbos.forEach(c => { if (c.premio_id === u.id) c.premio_id = null; });
  };
})();
