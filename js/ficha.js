/* Ficha completa do cliente no painel: frequência, quanto deixou, carimbos e cadastro. Usado por admin.html */
(function () {
  const E = window.EnytoApp, F = E.fila, L = E.fidelidade, K = E.ficha = {}, D = E.demoDB;
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  const noite = d => F.iso(new Date(new Date(d) - 4 * 36e5));          // a noite vai até as 4h
  const dias = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);
  const conta = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  /* tudo do cliente, sem limite de data (a lista do painel só traz 70 dias) */
  K.carregar = async id => {
    if (E.demo) return { usos: D.usos.filter(u => u.cliente_id === id), pagos: D.pagamentos.filter(g => g.cliente_id === id), faltas: 0, compras: E.gestao.comprasDemo(id) };
    const [u, g, f, m] = await Promise.all([
      E.sb.from('usos').select('*').eq('cliente_id', id).order('data', { ascending: false }),
      E.sb.from('pagamentos').select('*').eq('cliente_id', id),
      E.sb.from('presencas').select('id', { count: 'exact', head: true }).eq('cliente_id', id).eq('status', 'faltou'),
      E.sb.from('estoque_mov').select('tipo, valor, dia, quantidade, produto:produtos(nome), procedimento:procedimentos(nome)').eq('cliente_id', id).is('pai', null)
    ]);
    return { usos: ok(u), pagos: ok(g), faltas: f.error ? 0 : f.count || 0, compras: m.error ? [] : m.data };   // sem o gestao.sql: sem compras
  };

  /* a mesma conta de valor_do_uso() no banco, para registro sem o valor guardado */
  K.valor = u => {
    if (u.tipo !== 'avulso') return 0;
    if (u.valor != null) return Number(u.valor);
    const m = /\(R\$ ([\d.]+(?:,\d{1,2})?)\)$/.exec(u.servico);
    return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : F.VALOR[Object.keys(F.SERV).find(k => F.SERV[k] === u.servico)] || 0;
  };

  /* cada dinheiro conta uma vez: a visita avulsa vale o preço dela, e o pagamento avulso feito pelo site é o dessa visita.
     Só entra à parte o pagamento que passar do número de visitas avulsas (pagou e ainda não veio). */
  K.resumo = (c, d) => {
    const usos = [...d.usos].sort((a, b) => new Date(b.data) - new Date(a.data));
    const compras = d.compras || [], procs = compras.filter(x => x.tipo === 'procedimento');
    const noites = [...new Set([...usos.map(u => noite(u.data)), ...procs.map(x => x.dia)])].sort().reverse();   // igual a ranking_clientes() no banco
    const avulsos = usos.filter(u => u.tipo === 'avulso'), pagos = d.pagos.filter(g => g.status === 'pago');
    const dia = g => g.pago_em || noite(g.criado_em);
    const mens = pagos.filter(g => F.PAGAR[g.tipo].plano).sort((a, b) => dia(b).localeCompare(dia(a)));
    const adiant = pagos.filter(g => !F.PAGAR[g.tipo].plano).sort((a, b) => dia(b).localeCompare(dia(a))).slice(0, Math.max(0, pagos.length - mens.length - avulsos.length));
    const soma = (l, f) => l.reduce((s, x) => s + f(x), 0), g = x => Number(x.valor);
    const media = noites.length > 1 ? Math.round(dias(noites[noites.length - 1], noites[0]) / (noites.length - 1)) : null;
    const atras = noites.length ? dias(noites[0], F.dia()) : null;
    const mov = [...usos.map(u => ({ dia: noite(u.data), t: u.servico.replace(/ \(R\$ [\d.,]+\)$/, '') + (u.pessoa ? ` de ${u.pessoa}` : ''), s: { plano: 'Uso do plano', premio: u.servico === E.indicacao.PREMIO ? 'Prêmio de indicação' : 'Prêmio do cartão' }[u.tipo] || 'Avulso', v: u.tipo === 'avulso' ? F.reais(K.valor(u)) : u.tipo === 'premio' ? 'grátis' : 'no plano' })),
      ...mens.map(x => ({ dia: dia(x), t: `Mensalidade ${F.PAGAR[x.tipo].nome}`, s: 'Pagamento', v: F.reais(x.valor), pg: true })),
      ...adiant.map(x => ({ dia: dia(x), t: F.PAGAR[x.tipo].nome, s: 'Pagou pelo site, sem visita registrada', v: F.reais(x.valor), pg: true })),
      ...compras.map(x => ({ dia: x.dia, t: (x.produto || x.procedimento || {}).nome || 'Produto', s: x.tipo === 'procedimento' ? 'Procedimento' : 'Compra de produto', v: F.reais(x.valor), pg: true }))]
      .sort((a, b) => b.dia.localeCompare(a.dia));
    const inicio = [c.criado_em && noite(c.criado_em), ...mov.map(m => m.dia)].filter(Boolean).sort()[0] || null;
    const [y, m] = F.dia().split('-').map(Number);
    const meses = Array.from({ length: 6 }, (_, i) => F.iso(new Date(y, m - 6 + i, 1)).slice(0, 7)).map(k => ({ k, n: noites.filter(x => x.startsWith(k)).length }));
    return { visitas: noites.length, media, atras, ultima: noites[0] || null, mov, inicio, meses, avulsos: avulsos.length, vAvulso: soma(avulsos, K.valor), mens: mens.length, vMens: soma(mens, g),
      adiant: adiant.length, vAdiant: soma(adiant, g), compras: compras.length, vCompras: soma(compras, g), premios: usos.filter(u => u.tipo === 'premio' && u.servico !== E.indicacao.PREMIO).length, faltas: d.faltas, abertos: d.pagos.filter(x => x.status === 'aberto').length,
      total: soma(avulsos, K.valor) + soma(mens, g) + soma(adiant, g) + soma(compras, g), temHistorico: usos.length > 0 || pagos.length > 0 || compras.length > 0 };
  };

  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  /* v = { c, dados, fid, email, editor, chip, tudo, confirma } */
  K.html = v => {
    const { c, fid } = v, id = E.esc(c.id), nome = E.esc(c.nome || 'Sem nome'), topo = '<button class="btn ghost sm" type="button" data-a="voltarLista">← Voltar à lista</button>';
    if (!v.dados) return `${topo}<h1>${nome}</h1><p class="mute" role="status">${v.erro ? `Não foi possível abrir a ficha: ${E.esc(v.erro)}` : 'Abrindo a ficha…'}</p>`;
    const r = K.resumo(c, v.dados), tel = E.esc(c.telefone || 'sem telefone'), cfg = fid.cfg, st = cfg && L.estado(fid.carimbos, cfg, c.id);
    const kpi = (n, t) => `<div><b>${n}</b><span>${t}</span></div>`;
    const lista = v.tudo ? r.mov : r.mov.slice(0, 10), off = !!c.desativado_em, plano = c.ativo && c.plano;
    const parte = (n, val, t) => n ? `<li><span>${t}</span><b>${F.reais(val)}</b></li>` : '';
    let h = `${topo}<header class="fch"><div><h1>${nome}${F.club(c) ? F.COROA : ''}</h1><div class="mute">${F.telOk(c.telefone) ? `<a href="https://wa.me/55${F.telNum(c.telefone)}" target="_blank" rel="noopener">${tel}</a>` : tel}${v.email ? ` · ${E.esc(v.email)}` : ''}</div>
      <div class="mute">${c.criado_em ? `Cadastro feito em ${E.fmtData(c.criado_em)}` : ''}</div></div>${off ? '<span class="chip full">Desativado</span>' : v.chip}</header>
      <div class="kpis">${kpi(F.reais(r.total), 'deixou na barbearia')}${kpi(r.visitas, r.visitas === 1 ? 'visita' : 'visitas')}${kpi(r.media ? conta(r.media, 'dia', 'dias') : '–', r.media ? 'entre uma visita e outra' : 'intervalo: precisa de 2 visitas')}${kpi(r.ultima ? E.fmtData(r.ultima).slice(0, 5) : '–', r.ultima ? `última visita, ${r.atras > 0 ? `há ${conta(r.atras, 'dia', 'dias')}` : 'hoje'}` : 'ainda não veio')}</div>
      <p class="mute fnota">${r.inicio ? `Registros desde ${E.fmtData(r.inicio)}. O que veio antes não aparece aqui.` : 'Ainda não há registro deste cliente.'}</p>`;
    if (r.media && r.visitas > 2 && r.atras > r.media * 1.5) h += `<p class="aviso2">${E.esc(c.nome.split(' ')[0])} costuma vir a cada ${conta(r.media, 'dia', 'dias')} e já faz ${r.atras} que não aparece. Vale mandar uma mensagem.</p>`;
    h += `<div class="fcol"><section class="fbox"><h2>Quanto deixou</h2><ul class="fval">${parte(r.avulsos, r.vAvulso, conta(r.avulsos, 'atendimento avulso', 'atendimentos avulsos'))}${parte(r.mens, r.vMens, conta(r.mens, 'mensalidade recebida', 'mensalidades recebidas'))}${parte(r.adiant, r.vAdiant, `${conta(r.adiant, 'pagamento', 'pagamentos')} pelo site sem visita registrada`)}${parte(r.compras, r.vCompras, 'produtos e procedimentos')}<li class="t"><span>Total</span><b>${F.reais(r.total)}</b></li></ul>
        <small class="mute">Uso do plano não soma de novo, e o prêmio do cartão é grátis.${c.plano ? ' A mensalidade só entra depois que você toca em <b>Recebi</b>.' : ''}</small></section>
      <section class="fbox"><h2>Frequência</h2><ul class="fmes">${r.meses.map(m => `<li class="${m.n ? 'on' : ''}"><b>${m.n}</b><span>${MES[+m.k.slice(5) - 1]}</span></li>`).join('')}</ul><small class="mute">Visitas por mês, nos últimos 6 meses.${r.faltas ? ` Marcou e não apareceu: ${conta(r.faltas, 'vez', 'vezes')}.` : ''}</small></section>
      ${cfg ? `<section class="fbox"><h2>Cartão fidelidade</h2><p class="fcar"><b>${st.total}</b> ${st.total === 1 ? 'carimbo válido' : 'carimbos válidos'}</p><small class="mute">${!cfg.ligado ? 'O cartão está desligado.' : st.pronto ? `<b>Prêmio liberado:</b> ${E.esc(cfg.premio)}, ${st.usar ? `até ${E.fmtData(st.usar)}, vence ${L.emDias(st.resta)}` : `até ${E.fmtData(st.ate)}, sem dia de uso até lá`}.` : F.club(c) ? 'Assinante não junta carimbo.' : `Faltam ${cfg.meta - st.n} para ganhar: ${E.esc(cfg.premio)}.${st.ate ? ` O carimbo mais antigo vence ${L.emDias(st.resta)}.` : ""}`}${r.premios ? ` Já usou ${conta(r.premios, 'prêmio', 'prêmios')}.` : ''}</small></section>` : ''}</div>
      <section class="fbox"><h2>Histórico</h2>${lista.length ? `<ol class="fhis">${lista.map(m => `<li class="${m.pg ? 'pg' : ''}"><time>${E.fmtData(m.dia)}</time><span>${E.esc(m.t)}<small>${m.s}</small></span><b>${m.v}</b></li>`).join('')}</ol>${r.mov.length > lista.length ? `<button class="btn ghost sm" type="button" data-a="fichaTudo">Ver todos os ${r.mov.length}</button>` : ''}` : '<p class="mute">Nenhuma visita ou pagamento ainda.</p>'}</section>
      <section class="fbox"><h2>Corrigir dados</h2>${v.editor}</section>${K.boxSenha(v)}`;
    if (!('desativado_em' in c)) return h;                               // o ficha.sql ainda não rodou
    const quem = `<b>${nome}</b>, WhatsApp <b>${tel}</b>`, b = (a, t, cls = 'ghost ') => `<button class="btn ${cls}sm" type="button" data-a="${a}" data-id="${id}">${t}</button>`;
    h += `<section class="fbox"><h2>Cadastro falso ou repetido</h2>`;
    if (v.confirma === 'excluir') h += `<div class="conf"><span>Excluir ${quem}? O cadastro e o login são apagados e <b>não tem volta</b>.${r.abertos ? ' <b style="color:var(--am)">Atenção: esta pessoa tocou em pagar pelo site. Confira na InfinitePay antes.</b>' : ''}</span><div class="acts">${b('excluirSim', 'Excluir de vez', 'perigo ')}${b('fichaNao', 'Cancelar')}</div></div>`;
    else if (v.confirma === 'desativar') h += `<div class="conf"><span>Desativar ${quem}? A pessoa sai da lista e não consegue entrar na fila. O histórico fica guardado, e você pode reativar.</span><div class="acts">${b('desativarSim', 'Desativar', '')}${b('fichaNao', 'Cancelar')}</div></div>`;
    else if (off) h += `<p class="mute">Desativado em ${E.fmtData(c.desativado_em)}. Não aparece na lista nem entra na fila.</p><div class="acts">${b('reativar', 'Reativar cadastro', '')}${r.temHistorico ? '' : b('excluir', 'Excluir cadastro')}</div>`;
    else h += `<p class="mute">${plano ? 'Este cliente tem assinatura ativa. Para desativar, pause o plano primeiro.' : r.temHistorico ? 'Este cliente já tem visita ou pagamento, então não dá para excluir sem estragar suas contas. Você pode desativar.' : 'Sem visita e sem pagamento: pode excluir.'}</p>${plano ? '' : `<div class="acts">${r.temHistorico ? '' : b('excluir', 'Excluir cadastro')}${b('desativar', 'Desativar')}</div>`}`;
    return h + '</section>';
  };

  /* o cliente esqueceu a senha: o barbeiro cria uma provisória, que aparece uma vez só */
  K.boxSenha = v => {
    const { c } = v, id = E.esc(c.id), b = (a, t, cls = 'ghost ') => `<button class="btn ${cls}sm" type="button" data-a="${a}" data-id="${id}">${t}</button>`;
    const link = v.email ? b('linkSenha', 'Enviar link por e-mail') : '', prov = 'trocar_senha' in c;
    if (!prov && !link) return '';
    const msg = `Oi, ${(c.nome || '').split(' ')[0]}! Sua senha provisória da Enyto Barbearia é:\n\n${v.senha}\n\nEntre por este link${v.email ? `, que já abre com o seu e-mail (${v.email})` : ' com o e-mail do seu cadastro'}:\n${new URL('cliente' + (v.email ? '#entrar=' + encodeURIComponent(v.email) : ''), location.href).href}\n\nO site vai pedir para você criar a sua senha.`;
    return `<section class="fbox"><h2>Esqueceu a senha</h2>${v.senha ? `<p>Senha provisória de <b>${E.esc(c.nome)}</b>:</p><p class="fsenha">${E.esc(v.senha)}</p><p class="mute">Ela só aparece agora. Quando ele entrar, o site pede para criar a dele.${v.email ? ` Ele entra com o e-mail <b style="color:var(--ink);overflow-wrap:anywhere">${E.esc(v.email)}</b>.` : ''}</p><p class="mute"><b style="color:var(--am)">Não entre com ela no seu celular:</b> se você criar outra senha lá, a dele para de funcionar.</p>
        <div class="acts">${F.telOk(c.telefone) ? `<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/55${F.telNum(c.telefone)}?text=${encodeURIComponent(msg)}">Enviar no WhatsApp</a>` : ''}${b('copiarSenha', 'Copiar senha')}</div>`
      : v.confirma === 'senha' ? `<div class="conf"><span>Criar uma senha nova para <b>${E.esc(c.nome)}</b>? A senha atual deixa de funcionar. Confira antes se é ele mesmo pedindo, pelo WhatsApp <b>${E.esc(c.telefone || 'do cadastro')}</b>.</span><div class="acts">${b('senhaSim', 'Criar senha', '')}${b('fichaNao', 'Cancelar')}</div></div>`
      : `<p class="mute">${prov ? 'Crie uma senha provisória e mande pelo WhatsApp.' : 'O link chega no e-mail do cadastro.'}${c.trocar_senha ? ' <b style="color:var(--am)">Já tem uma provisória que ele ainda não trocou.</b>' : ''}</p><div class="acts">${prov ? b('senha', 'Criar senha provisória', '') : ''}${link}</div>`}</section>`;
  };
  K.senha = async c => {
    if (!E.demo) return ok(await E.sb.rpc('criar_senha_provisoria', { p_cliente: c.id }));
    c.trocar_senha = true; return 'k7mw3dxe';
  };

  K.desativar = async (c, sim) => {
    if (!E.demo) return ok(await E.sb.rpc('desativar_cliente', { p_cliente: c.id, p_desativar: sim }));
    c.desativado_em = sim ? new Date().toISOString() : null;
    if (sim) { D.presencas = D.presencas.filter(p => p.cliente_id !== c.id || p.status !== 'confirmado' || p.chamado_em); D.futuras = D.futuras.filter(p => p.cliente_id !== c.id); }
  };
  K.excluir = async c => {
    if (!E.demo) return ok(await E.sb.rpc('excluir_cliente', { p_cliente: c.id }));
    D.clientes.splice(D.clientes.indexOf(c), 1);
    D.presencas = D.presencas.filter(p => p.cliente_id !== c.id); D.futuras = D.futuras.filter(p => p.cliente_id !== c.id);
  };

  if (E.demo) {
    const ha = n => new Date(Date.now() - n * 864e5).toISOString();
    D.clientes.push({ id: 'd5', nome: 'Asdf Teste', telefone: '(81) 99999-9999', plano: null, inicio: null, ativo: false, email: 'asdf@exemplo.com', nascimento: null, pago_ate: null });
    D.clientes.forEach((c, i) => { c.desativado_em = null; c.trocar_senha = false; c.criado_em = c.criado_em || ha([80, 100, 3, 110][i] ?? 1); });
    [['d4', 'avulso', 'Corte', 38], ['d4', 'avulso', 'Corte dos gêmeos (R$ 60)', 61], ['d4', 'avulso', 'Corte + barba', 84], ['d4', 'avulso', 'Corte', 107],
      ['d2', 'plano', 'Corte', 27], ['d2', 'plano', 'Corte', 34], ['d2', 'plano', 'Corte', 41], ['d2', 'plano', 'Corte', 48], ['d2', 'avulso', 'Corte', 62], ['d2', 'avulso', 'Corte', 97],
      ['d1', 'avulso', 'Corte + barba', 44], ['d1', 'avulso', 'Corte + barba', 78]].forEach(([cliente_id, tipo, servico, n]) => D.usos.push({ id: 900 + n, cliente_id, tipo, servico, data: ha(n) }));
    [['d2', 'plano_corte', 50], ['d2', 'plano_corte', 20], ['d1', 'plano_combo', 12], ['d4', 'corte', 38]].forEach(([cliente_id, tipo, n], i) => D.pagamentos.push({ id: 50 + i, cliente_id, tipo, valor: F.PAGAR[tipo].valor, status: 'pago', criado_em: ha(n), pago_em: ha(n).slice(0, 10) }));
  }
})();
