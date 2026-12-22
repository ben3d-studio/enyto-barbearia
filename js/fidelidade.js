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
    return { total: v.length, n: Math.min(v.length, cfg.meta), sobra: Math.max(0, v.length - cfg.meta), pronto,
      hojeVale: cfg.dias.includes(semana()), ate: ref ? mais(ref.dia, cfg.validade_dias) : null,
      extra: v.filter(c => !c.uso_id).pop() || null };
  };
  L.mostra = (cfg, cli, st) => !!(cfg && cfg.ligado && (!F.club(cli) || st.pronto));

  /* o cartão que o cliente vê */
  L.cartao = (cfg, st) => {
    const falta = cfg.meta - st.n, premio = E.esc(cfg.premio), dias = L.diasTxt(cfg.dias);
    const casas = Array.from({ length: cfg.meta }, (_, i) => i < st.n
      ? `<li class="c" style="--r:${[-9, 6, -4, 10, -7][i % 5]}deg;--d:${i * .09}s"><img src="img/logo.png" alt=""></li>` : `<li>${i + 1}</li>`).join('');
    return `<div class="card fid ${st.pronto ? 'pronto' : ''}"><h2>Cartão fidelidade<b>${st.pronto ? `${premio}: liberado!` : falta === 1 ? `Falta só 1 para ganhar` : `Faltam ${falta} para ganhar`}</b></h2>
      <ol class="casas" aria-label="${st.n} de ${cfg.meta} carimbos">${casas}<li class="premio"><span>${st.pronto ? '✓ ' : ''}${premio}</span></li></ol>
      <p>${st.pronto ? `Use ${dias}, até <strong>${E.fmtData(st.ate)}</strong>. É só avisar o barbeiro.${st.sobra ? ` E você já tem ${st.sobra} ${st.sobra > 1 ? 'carimbos' : 'carimbo'} no próximo cartão.` : ''}`
        : `A cada ${cfg.meta} serviços avulsos pagos, você ganha: <strong>${premio}</strong>.`}</p>
      <small>1 serviço avulso pago = 1 carimbo. Cada carimbo vale ${cfg.validade_dias} dias${!st.pronto && st.ate ? ` (o mais antigo vale até ${E.fmtData(st.ate)})` : ''}. O prêmio pode ser usado ${dias}.</small></div>`;
  };

  /* linha do cartão na ficha do cliente, no painel */
  L.linha = (cfg, st, id) => {
    const b = (a, t, cls = 'ghost ') => `<button class="btn ${cls}sm" data-a="${a}" data-id="${E.esc(id)}">${t}</button>`;
    return `<div class="fidl"><div class="uso"><b>${st.n}<small>/${cfg.meta}</small></b><div class="dots">${Array.from({ length: cfg.meta }, (_, i) => `<i class="${i < st.n ? 'u' : ''}"></i>`).join('')}</div></div>
      <div class="ren">${st.pronto ? `<strong>Prêmio liberado</strong> até ${E.fmtData(st.ate)}${st.hojeVale ? '' : ` · vale ${L.diasTxt(cfg.dias)}`}${st.sobra ? ` · mais ${st.sobra} no próximo cartão` : ''}` : 'Cartão fidelidade'}</div>
      <div class="acts">${st.pronto && st.hojeVale ? b('premio', `Usar prêmio: ${E.esc(cfg.premio)}`, '') : ''}${b('carimbar', 'Carimbo extra')}${st.extra ? b('tirarCarimbo', 'Tirar extra') : ''}</div></div>`;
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
  L.tirar = async c => {
    if (E.demo) D.carimbos.splice(D.carimbos.indexOf(c), 1);
    else ok(await E.sb.from('carimbos').delete().eq('id', c.id));
  };

  /* demonstração: o que o banco faz sozinho ao registrar e ao desfazer uma visita */
  E.demoUso = u => {
    const cfg = D.fidelidade;
    if (u.tipo === 'avulso' && cfg.ligado && !F.club(D.clientes.find(c => c.id === u.cliente_id))) D.carimbos.push({ id: seq(), cliente_id: u.cliente_id, uso_id: u.id, premio_id: null, dia: F.dia() });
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
