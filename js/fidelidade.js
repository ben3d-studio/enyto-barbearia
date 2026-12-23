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

  /* o texto do prêmio é o que fica gravado na visita, e o banco reconhece por ele */
  L.PREMIOS = [{ k: 'premio_barba', nome: 'Barba grátis', o: 'uma barba grátis', vale: 25 }, { k: 'premio_corte', nome: 'Corte grátis', o: 'um corte grátis', vale: 40 }];

  /* a mesma conta de fidelidade_uso() no banco: só o que não foi gasto e está dentro da validade */
  L.estado = (carimbos, cfg, id) => {
    const hoje = mais(F.dia(), 0), v = carimbos
      .filter(c => c.cliente_id === id && Number(c.saldo) > 0 && mais(c.dia, cfg.validade_dias) >= hoje)
      .sort((a, b) => a.dia.localeCompare(b.dia) || a.id - b.id);
    const total = v.reduce((s, c) => s + Number(c.saldo), 0);
    const premios = L.PREMIOS.map(p => ({ ...p, custo: cfg[p.k], falta: Math.max(0, cfg[p.k] - total), pronto: total >= cfg[p.k] })).sort((a, b) => a.custo - b.custo);
    /* até quando o valor ainda alcança cada prêmio: soma do mais novo para o mais antigo */
    premios.filter(p => p.pronto).forEach(p => {
      let s = 0, i = v.length;
      while (s < p.custo) s += Number(v[--i].saldo);
      p.ate = mais(v[i].dia, cfg.validade_dias);
      /* o prêmio só vale em alguns dias da semana: conta até o último dia em que ainda dá para usar */
      let usar = new Date(p.ate);
      while (usar >= hoje && !cfg.dias.includes(usar.getDay())) usar.setDate(usar.getDate() - 1);
      p.usar = usar < hoje ? null : usar;
    });
    const prontos = premios.filter(p => p.pronto), melhor = prontos[prontos.length - 1] || null;
    const ate = melhor ? melhor.ate : v[0] ? mais(v[0].dia, cfg.validade_dias) : null, usar = melhor ? melhor.usar : null, fim = melhor ? usar : ate;
    return { total, premios, prontos, melhor, pronto: !!melhor, prox: premios.find(p => !p.pronto) || null, ate, usar,
      resta: fim ? Math.round((fim - hoje) / 864e5) : null,
      vence: v.filter(c => c.dia === v[0].dia).reduce((s, c) => s + Number(c.saldo), 0),   // o que sai do cartão primeiro
      hojeVale: cfg.dias.includes(semana()) };
  };
  L.mostra = (cfg, cli, st) => !!(cfg && cfg.ligado && (!F.club(cli) || st.pronto));

  /* contagem de dias até vencer: 0 = hoje é o último dia */
  L.emDias = n => n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
  L.PERTO = 15;                      // a partir daqui a contagem fica em destaque
  L.prazo = st => {
    if (!st.ate) return '';
    const n = st.resta, num = `<b>${n}</b><span>${n === 1 ? 'dia' : 'dias'}</span>`, data = d => `${F.semana(F.iso(d))}, ${E.fmtData(d)}`;
    const premio = st.melhor && `${st.melhor.nome.split(' ')[0].toLowerCase()} grátis`, seu = st.melhor && (st.melhor.k === 'premio_barba' ? 'sua ' : 'seu ') + premio, vence = F.reais(st.vence);
    if (st.pronto && !st.usar) return `<div class="prazo perto"><p>O valor para ${seu} vence em ${data(st.ate)}, e até lá não tem mais dia de usar. <strong>Fale com o barbeiro.</strong></p></div>`;
    const txt = st.pronto ? n === 0 ? `<strong>Hoje é o último dia</strong> para usar ${seu}.` : n === 1 ? `<strong>Amanhã é o último dia</strong> para usar ${seu} (${data(st.usar)}).` : `para usar ${seu}.<small>O último dia é ${data(st.usar)}.</small>`
      : n === 0 ? `<strong>${vence} vencem hoje.</strong> Depois de hoje, saem do cartão.` : n === 1 ? `<strong>${vence} vencem amanhã</strong> (${data(st.ate)}).` : `para ${vence} vencerem.<small>Valem até ${data(st.ate)}.</small>`;
    return `<div class="prazo ${n <= L.PERTO ? 'perto' : ''}">${n > 1 ? `<div class="n">${num}</div>` : ''}<p>${txt}</p></div>`;
  };

  /* a barra vai até o prêmio mais caro, com uma marca em cada prêmio */
  const barra = st => {
    const fim = st.premios[st.premios.length - 1].custo, pc = x => Math.min(100, x / fim * 100);
    return `<div class="fbarra" role="img" aria-label="${F.reais(st.total)} juntados de ${F.reais(fim)}"><i style="width:${pc(st.total)}%"></i>${st.premios.map(p => `<b class="${p.pronto ? 'ok' : ''}" style="left:${pc(p.custo)}%"></b>`).join('')}</div>`;
  };

  /* o cartão que o cliente vê */
  L.cartao = (cfg, st) => {
    const dias = L.diasTxt(cfg.dias), p = st.prontos, x = st.prox;
    const titulo = p.length > 1 ? 'Prêmio liberado: escolha o seu!' : p.length ? `${p[0].nome}: ${p[0].k === 'premio_barba' ? 'liberada' : 'liberado'}!` : `Faltam ${F.reais(x.falta)} para ganhar ${x.o}`;
    return `<div class="card fid ${st.pronto ? 'pronto' : ''}"><h2>Cartão fidelidade<b>${titulo}</b></h2>
      <div class="junto"><img src="img/logo.png" alt=""><p><b>${F.reais(st.total)}</b><span>${st.total ? 'juntados no seu cartão' : 'Seu próximo serviço já começa a somar'}</span></p></div>
      ${barra(st)}
      <ul class="trocas">${st.premios.map(q => `<li class="${q.pronto ? 'ok' : ''}"><span><b>${q.nome}</b><small>com ${F.reais(q.custo)}</small></span><strong>${q.pronto ? '✓ pode usar' : `faltam ${F.reais(q.falta)}`}</strong></li>`).join('')}</ul>
      ${L.prazo(st)}
      <p>${st.pronto ? `Use ${dias}. É só avisar o barbeiro. ${p.length > 1 ? 'Você escolhe um prêmio, e o' : x ? `Se preferir, continue juntando para ganhar ${x.o}. O` : 'O'} que sobrar continua no cartão.`
        : 'Cada serviço avulso soma no cartão o valor que você pagou.'}</p>
      <small>Cada valor vale ${cfg.validade_dias} dias a partir da visita. O prêmio pode ser usado ${dias}.</small></div>`;
  };

  /* linha do cartão na ficha do cliente, no painel. somar = mostrar o ajuste à mão */
  L.linha = (cfg, st, id, somar) => {
    const b = (a, t, cls = 'ghost ', x = '') => `<button class="btn ${cls}sm" data-a="${a}" data-id="${E.esc(id)}" ${x}>${t}</button>`;
    return `<div class="fidl"><div class="uso"><b>${F.reais(st.total)}</b>${barra(st)}</div>
      <div class="ren">${st.pronto ? `<strong>Pode ganhar: ${st.prontos.map(p => p.nome.split(' ')[0].toLowerCase()).join(' ou ')}</strong> ${st.usar ? `até ${E.fmtData(st.usar)}, ${st.resta === 0 ? 'último dia hoje' : `vence ${L.emDias(st.resta)}`}` : `até ${E.fmtData(st.ate)}, sem dia de uso até lá`}${st.hojeVale ? '' : ` · vale ${L.diasTxt(cfg.dias)}`}`
        : `Cartão fidelidade · faltam ${F.reais(st.prox.falta)} para ${st.prox.nome.split(' ')[0].toLowerCase()}${st.ate ? ` · ${F.reais(st.vence)} vencem ${L.emDias(st.resta)}` : ''}`}</div>
      <div class="acts">${st.hojeVale ? st.prontos.map(p => b('premio', `Usar: ${p.nome} · ${F.reais(p.custo)}`, '', `data-s="${p.nome}"`)).join('') : ''}${b('somar', 'Somar ou retirar valor')}</div>
      ${somar ? `<div class="conf"><label>Valor em R$<input id="cv-${E.esc(id)}" type="number" inputmode="decimal" min="0.01" max="2000" step="0.01" placeholder="Ex.: 40"></label>
        <div class="acts">${Object.keys(F.VALOR).map(k => b('cartaoPreco', `${F.SERV[k]} · ${F.VALOR[k]}`, 'ghost ', `data-v="${F.VALOR[k]}"`)).join('')}</div>
        <div class="acts">${b('cartaoMais', 'Somar', '')}${st.total ? b('cartaoMenos', 'Retirar') : ''}<button class="btn ghost sm" data-a="fechar">Cancelar</button></div></div>` : ''}</div>`;
  };

  /* no painel: quanto cada regra devolve ao cliente. Acima de 25% avisa */
  L.conta = v => L.PREMIOS.map(p => {
    const c = +v[p.k]; if (!(c >= p.vale)) return '';
    const d = Math.round(p.vale / c * 100);
    return `<span class="${d > 25 ? 'aviso2' : 'mute'}">${p.nome} com ${F.reais(c)}: você devolve ${d}% do que ele pagou${d > 25 ? '. É muito desconto para os seus preços' : ''}.</span>`;
  }).join('');

  /* ---------- dados ---------- */
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  if (E.demo) {
    D.fidelidade = { ligado: true, premio_barba: 140, premio_corte: 200, dias: [1, 2, 3], validade_dias: 120 };
    const iso = n => { const d = mais(F.dia(), -n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    D.carimbos = [45, 30, 15].map((n, i) => ({ id: i + 1, cliente_id: 'd4', uso_id: n === 15 ? 0 : null, valor: 40, saldo: 40, dia: iso(n) }));
    D.gastos = [];
  }
  /* sem o fidelidade-valor.sql no banco, o cartão só não aparece */
  L.carregar = async id => {
    if (E.demo) return { cfg: D.fidelidade, carimbos: D.carimbos };
    try {
      const cfg = ok(await E.sb.from('fidelidade_config').select('*').eq('id', 1).single());
      let q = E.sb.from('carimbos').select('*').gt('saldo', 0).gte('dia', new Date(Date.now() - (cfg.validade_dias + 2) * 864e5).toISOString().slice(0, 10));
      if (id) q = q.eq('cliente_id', id);
      return { cfg, carimbos: ok(await q) };
    } catch (e) { return { cfg: null, carimbos: [] }; }
  };
  L.config = async dados => {
    if (E.demo) Object.assign(D.fidelidade, dados);
    else ok(await E.sb.from('fidelidade_config').update(dados).eq('id', 1));
  };
  const seq = () => 1 + D.carimbos.reduce((m, c) => Math.max(m, c.id), 0);
  /* valor negativo retira, começando pelo que entrou por último. A mesma conta de cartao_ajustar() no banco */
  L.ajustar = async (id, valor) => {
    if (!E.demo) return ok(await E.sb.rpc('cartao_ajustar', { p_cliente: id, p_valor: valor }));
    if (valor > 0) return void D.carimbos.push({ id: seq(), cliente_id: id, uso_id: null, valor, saldo: valor, dia: F.dia() });
    let falta = -valor;
    D.carimbos.filter(c => c.cliente_id === id && c.saldo > 0 && mais(c.dia, D.fidelidade.validade_dias) >= mais(F.dia(), 0))
      .sort((a, b) => b.dia.localeCompare(a.dia) || b.id - a.id).forEach(c => { const v = Math.min(c.saldo, falta); c.saldo -= v; falta -= v; });
  };

  /* demonstração: o que o banco faz sozinho ao registrar e ao desfazer uma visita */
  E.demoUso = u => {
    const cfg = D.fidelidade, valor = E.ficha.valor(u);
    if (u.tipo === 'avulso' && cfg.ligado && valor && !F.club(D.clientes.find(c => c.id === u.cliente_id))) D.carimbos.push({ id: seq(), cliente_id: u.cliente_id, uso_id: u.id, valor, saldo: valor, dia: F.dia() });
    if (u.tipo === 'premio') {
      let falta = cfg[L.PREMIOS.find(p => p.nome === u.servico).k];
      D.carimbos.filter(c => c.cliente_id === u.cliente_id && c.saldo > 0 && mais(c.dia, cfg.validade_dias) >= mais(F.dia(), 0))
        .sort((a, b) => a.dia.localeCompare(b.dia) || a.id - b.id).forEach(c => { const v = Math.min(c.saldo, falta); if (v) { c.saldo -= v; falta -= v; D.gastos.push({ premio_id: u.id, carimbo: c, valor: v }); } });
    }
    D.usos.unshift(u);
  };
  E.demoDesfazer = u => {
    D.usos.splice(D.usos.indexOf(u), 1);
    D.carimbos = D.carimbos.filter(c => c.uso_id !== u.id);
    D.gastos.filter(g => g.premio_id === u.id).forEach(g => { g.carimbo.saldo += g.valor; });
    D.gastos = D.gastos.filter(g => g.premio_id !== u.id);
  };
})();
