/* Estoque, procedimentos químicos e finanças: abas do painel, só para o barbeiro. Usado por admin.html
   Precisa do supabase/gestao.sql. Quem não é admin não recebe nada daqui: a trava está no banco. */
(function () {
  const E = window.EnytoApp, F = E.fila, G = E.gestao = {};
  const $ = id => document.getElementById(id), esc = E.esc, R = F.reais;
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  const falta = e => !!e && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code);
  /* aceita 35, 35,90 e 1.250,00. Vazio vira null; texto que não é número vira NaN */
  const num = t => { t = String(t ?? '').replace(/R\$|\s/g, ''); if (!t) return null; if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; };
  const br = v => v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ',');
  const qtd = v => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const cent = v => Math.round(v * 100) / 100;
  const cima = v => Math.ceil(v - 1e-9), cima5 = v => Math.ceil(v / 5 - 1e-9) * 5;

  /* ---------- as contas da sugestão ----------
     A lei não fixa porcentagem máxima. O teto de verdade é o preço de quem vende o mesmo por perto, por isso ele entra na conta. */
  const PADRAO = { margem: 80, desconto: 10, taxa: 0, valor_hora: 80 };
  const CLUB = 0.75;                              // no plano o corte sai a R$ 30 em vez de R$ 40: a hora do assinante vale 75%
  const liquido = c => 1 - c.taxa / 100;          // o que sobra depois da maquininha
  const doClub = (cliente, chao, c) => Math.min(cliente, Math.max(Math.round(cliente * (1 - c.desconto / 100)), cima(chao)));
  const descontoAte = (preco, chao) => Math.max(0, Math.floor((1 - chao / preco) * 100 + 1e-9));
  G.produto = (custo, mercado, c) => {
    if (!(custo > 0)) return null;
    const piso = custo / liquido(c), alvo = cima(custo * (1 + c.margem / 100) / liquido(c));
    const cliente = mercado && alvo > mercado ? Math.max(Math.floor(mercado), cima(piso)) : alvo;
    return { piso, cliente, limitado: cliente < alvo, assinante: doClub(cliente, piso, c), ate: descontoAte(cliente, piso) };
  };
  G.procedimento = (material, minutos, mercado, c) => {
    if (!(minutos > 0)) return null;
    const tempo = minutos / 60 * c.valor_hora, piso = material / liquido(c), justo = (material + tempo * CLUB) / liquido(c), alvo = cima5((material + tempo) / liquido(c));
    const cliente = mercado && alvo > mercado ? Math.max(Math.floor(mercado), cima(piso)) : alvo;
    return { material, tempo, piso, justo, cliente, limitado: cliente < alvo, assinante: doClub(cliente, Math.min(justo, cliente), c), ate: descontoAte(cliente, justo) };
  };
  /* aviso de um preço que ele escolheu: 'ruim' = perde dinheiro, 'pouco' = vale menos que cortar */
  const aviso = (quem, preco, s, c) => {
    if (preco == null || !s) return '';
    const sobra = preco * liquido(c) - (s.material ?? s.piso * liquido(c));
    if (sobra < -0.004) return `<p class="gav ruim"><b>Prejuízo para ${quem}:</b> por ${R(preco)} você perde ${R(cent(-sobra))} em cada um. O mínimo é ${R(cima(s.piso))}.</p>`;
    if (s.justo && preco < s.justo - 0.004) return `<p class="gav"><b>Pouco para ${quem}:</b> ${R(preco)} paga o produto, mas rende menos que cortar cabelo de assinante no mesmo tempo. A partir de ${R(cima(s.justo))} compensa.</p>`;
    return '';
  };

  /* ---------- banco ---------- */
  let cfg = PADRAO, produtos = [], procs = [], movs = [], clientes = [], fotos = {}, fin = null, rank = null, sumidos = null;
  const D = E.demo ? demo() : null;
  const rpc = async (f, p) => E.demo ? D[f](p) : ok(await E.sb.rpc(f, p));
  G.carregar = async () => {
    if (E.demo) { ({ cfg, produtos, procs, movs } = D); clientes = E.demoDB.clientes; return true; }
    const [c, p, q, m, cl] = await Promise.all([
      E.sb.from('gestao_config').select('*').eq('id', 1).maybeSingle(),
      E.sb.from('produtos').select('*').order('nome'),
      E.sb.from('procedimentos').select('*, itens:procedimento_itens(produto_id, rende)').order('nome'),
      E.sb.from('estoque_mov').select('*').is('pai', null).order('id', { ascending: false }).limit(40),
      E.sb.from('clientes').select('*').order('nome')
    ]);
    if (falta(c.error)) return false;             // o gestao.sql ainda não rodou
    const n = o => { for (const k of ['quantidade', 'minimo', 'custo', 'preco', 'preco_assinante', 'preco_mercado', 'custo_no_preco', 'outros', 'valor', 'margem', 'desconto', 'taxa', 'valor_hora']) if (o[k] != null) o[k] = Number(o[k]); return o; };
    cfg = n(ok(c) || { ...PADRAO }); produtos = ok(p).map(n); procs = ok(q).map(n); movs = ok(m).map(n);
    procs.forEach(x => x.itens.forEach(i => { i.rende = Number(i.rende); }));
    clientes = ok(cl).filter(x => !x.admin);
    const novas = produtos.map(x => x.foto).filter(f => f && !fotos[f]);
    if (novas.length) { const r = await E.sb.storage.from('produtos').createSignedUrls(novas, 43200); (r.data || []).forEach(x => { if (x.signedUrl) fotos[x.path] = x.signedUrl; }); }
    return true;
  };
  /* a foto do celular tem vários MB: vira um JPEG de até 900 px antes de subir */
  const reduzir = arq => new Promise((sim, nao) => {
    const i = new Image(), u = URL.createObjectURL(arq);
    i.onload = () => {
      const k = Math.min(1, 900 / Math.max(i.width, i.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(i.width * k)); c.height = Math.max(1, Math.round(i.height * k));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u); c.toBlob(b => b ? sim(b) : nao(new Error('Não consegui ler esta foto')), 'image/jpeg', 0.8);
    };
    i.onerror = () => { URL.revokeObjectURL(u); nao(new Error('Não consegui ler esta foto. Tente outra')); };
    i.src = u;
  });
  const guardarFoto = async blob => {
    const nome = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    if (E.demo) fotos[nome] = URL.createObjectURL(blob);
    else ok(await E.sb.storage.from('produtos').upload(nome, blob, { contentType: 'image/jpeg' }));
    return nome;
  };
  const apagarFoto = async nome => { if (nome && !E.demo) await E.sb.storage.from('produtos').remove([nome]).catch(() => null); };

  /* ---------- peças da tela ---------- */
  let aba = '', aberto = null, form = null, novaFoto = null, mes = E.hojeISO().slice(0, 7), dica = null;
  const SETA = '<svg class="seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const POTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M5 9h14v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM4 5h16v4H4z"/></svg>';
  const foto = (p, cls = '') => `<span class="gfoto ${cls}">${p.foto && fotos[p.foto] ? `<img src="${esc(fotos[p.foto])}" alt="${cls ? 'Foto de ' + esc(p.nome) : ''}">` : POTE}</span>`;
  const bt = (g, t, cls = 'ghost ', x = '') => `<button class="btn ${cls}sm" type="button" data-g="${g}" ${x}>${t}</button>`;
  const campo = (n, t, v = '', x = '', dicaT = '') => `<label>${t}<input name="${n}" value="${esc(v)}" autocomplete="off" ${x}>${dicaT ? `<small class="mute">${dicaT}</small>` : ''}</label>`;
  const din = (n, t, v, x = '', d = '') => campo(n, t, br(v), `inputmode="decimal" ${x}`, d);
  const data = (n, t) => campo(n, t, E.hojeISO(), `type="date" required max="${E.hojeISO()}"`);
  const salvar = (t = 'Salvar') => `<div class="acts full"><button class="btn sm" type="submit">${t}</button>${bt('fechar', 'Cancelar')}</div>`;
  const quem = () => `<label class="full">Quem é o cliente<select name="cliente"><option value="">Cliente sem assinatura</option><option value="club">Assinante (sem dizer o nome)</option>${clientes.filter(c => !c.desativado_em).map(c => `<option value="${esc(c.id)}">${esc(c.nome)}${F.club(c) ? ' 👑' : ''}</option>`).join('')}</select></label>`;
  const ehClub = v => v === 'club' || F.club(clientes.find(c => c.id === v));
  const achar = (l, id) => l.find(x => String(x.id) === String(id));
  const kpi = (v, t) => `<div><b>${v}</b><span>${t}</span></div>`;
  const material = (itens, outros) => (itens || []).reduce((s, i) => { const p = achar(produtos, i.produto_id); return s + (p && i.rende > 0 ? p.custo / i.rende : 0); }, 0) + (outros || 0);
  const custoDe = q => material(q.itens, q.outros);

  /* o quadro da sugestão: preço, conta e desconto. Serve para produto e procedimento */
  function quadro(s, preco, precoA, usar) {
    const conta = s.material != null
      ? `${R(cent(s.material))} de produto + ${R(cent(s.tempo))} pelo tempo na cadeira${cfg.taxa ? ` + ${br(cfg.taxa)}% da maquininha` : ''}.`
      : `${R(cent(s.piso * liquido(cfg)))} de custo + ${br(cfg.margem)}% de ganho${cfg.taxa ? ` + ${br(cfg.taxa)}% da maquininha` : ''}.`;
    const ganho = p => R(cent(p * liquido(cfg) - (s.material ?? s.piso * liquido(cfg))));
    return `<div class="gsug"><div class="gduas"><div><span>Cliente</span><b>${R(s.cliente)}</b><small>sobram ${ganho(s.cliente)}</small></div><div><span>Assinante 👑</span><b>${R(s.assinante)}</b><small>sobram ${ganho(s.assinante)}</small></div></div>
      <p>${conta} ${s.limitado ? '<b>Segurei no preço que se cobra por aí.</b>' : ''}</p>
      <p>${s.ate ? `Desconto máximo para o assinante ${s.justo ? 'sem ganhar menos que num corte' : 'sem prejuízo'}: <b>${s.ate}%</b>.` : 'Não sobra espaço para desconto.'}</p>
      ${s.limitado && s.justo && s.cliente < s.justo ? '<p class="gav"><b>Atenção:</b> por esse preço, cortar cabelo rende mais no mesmo tempo.</p>' : ''}${usar ? `<div class="acts">${bt('usar', 'Usar estes preços')}</div>` : ''}</div>${aviso('o cliente', preco, s, cfg)}${aviso('o assinante', precoA, s, cfg)}`;
  }

  /* ---------- estoque ---------- */
  function formProduto(p) {
    const novo = !p; p = p || { vende: true, minimo: 1 };
    return `<form class="fbox gform" data-form="produto" data-id="${p.id || ''}"><h2>${novo ? 'Novo produto' : 'Editar produto'}</h2><div class="ed">
      <div class="full gpega">${foto(p, 'grande')}<label class="btn ghost sm">${p.foto ? 'Trocar foto' : 'Pôr foto'}<input type="file" accept="image/*" name="arquivo" class="gfile"></label></div>
      <span class="full gcampo">${campo('nome', 'Nome', p.nome, 'required maxlength="80" placeholder="Ex.: Pomada modeladora"')}</span>
      <label class="chk full"><input name="vende" type="checkbox" ${p.vende ? 'checked' : ''}> Vendo este produto aos clientes</label>
      ${novo ? `${campo('quantidade', 'Quantos comprei', '', 'inputmode="decimal" required placeholder="Ex.: 10"')}${din('unidade', 'Paguei em cada um (R$)', null, 'required placeholder="Ex.: 20"')}${data('dia', 'Dia da compra')}` : ''}
      ${campo('minimo', 'Avisar quando restar', br(p.minimo), 'inputmode="decimal" required')}
      ${novo ? '<label class="chk full"><input name="caixa" type="checkbox" checked> Lançar esta compra nas saídas</label>' : ''}
      <div class="full gvenda">${din('preco_mercado', 'Quanto cobram por aí (R$, opcional)', p.preco_mercado, 'placeholder="Ex.: 40"', 'Olhe em outra barbearia ou loja. É a melhor defesa contra preço abusivo.')}
        <div data-sug></div>
        <div class="ed gsem">${din('preco', 'Meu preço (R$)', p.preco)}${din('preco_assinante', 'Preço do assinante (R$)', p.preco_assinante)}</div><div data-av></div></div>
      ${salvar()}</div></form>`;
  }
  function formProc(q) {
    q = q || { itens: [], outros: 0, minutos: 60 };
    const linha = i => `<div class="gitem"><label>Produto<select name="produto_id"><option value="">Escolha</option>${produtos.filter(p => p.ativo || p.id === i.produto_id).map(p => `<option value="${p.id}" ${String(p.id) === String(i.produto_id) ? 'selected' : ''}>${esc(p.nome)} · ${R(cent(p.custo))}</option>`).join('')}</select></label>
      <label>Uma unidade faz quantos?<input name="rende" inputmode="decimal" placeholder="Ex.: 10" value="${br(i.rende)}"></label><button class="btn ghost sm" type="button" data-g="tiraItem" aria-label="Tirar produto">✕</button></div>`;
    form.linha = linha;
    return `<form class="fbox gform" data-form="proc" data-id="${q.id || ''}"><h2>${q.id ? 'Editar procedimento' : 'Novo procedimento'}</h2><div class="ed">
      <span class="full gcampo">${campo('nome', 'Nome', q.nome, 'required maxlength="80" placeholder="Ex.: Relaxamento"')}</span>
      ${campo('minutos', 'Tempo na cadeira (minutos)', q.minutos, 'type="number" inputmode="numeric" min="5" max="600" required')}
      ${din('outros', 'Luva, touca e descartáveis (R$)', q.outros)}
      <div class="full gitens" data-itens><b>Produtos que gasta</b>${(q.itens.length ? q.itens : [{}]).map(linha).join('')}</div>
      <div class="acts full">${bt('maisItem', 'Mais um produto')}</div>
      <span class="full gcampo">${din('preco_mercado', 'Quanto cobram por aí (R$, opcional)', q.preco_mercado)}</span>
      <div class="full" data-sug></div>
      ${din('preco', 'Meu preço (R$)', q.preco)}${din('preco_assinante', 'Preço do assinante (R$)', q.preco_assinante)}<div class="full" data-av></div>
      <p class="mute full gmini">Use só produto regularizado na Anvisa. Formol e ácido glioxílico são proibidos para alisar.</p>
      ${salvar()}</div></form>`;
  }
  const formComprar = p => `<form class="ed" data-form="comprar" data-id="${p.id}">${campo('quantidade', 'Quantos comprei', '', 'inputmode="decimal" required')}${din('unidade', 'Paguei em cada um (R$)', null, 'required')}${data('dia', 'Dia da compra')}
    <label class="chk full"><input name="caixa" type="checkbox" checked> Lançar esta compra nas saídas</label>${salvar('Pôr no estoque')}</form>`;
  const formVender = p => `<form class="ed" data-form="vender" data-id="${p.id}">${quem()}${campo('quantidade', 'Quantos', '1', 'inputmode="decimal" required')}${din('valor', 'Recebi no total (R$)', p.preco, 'required')}${data('dia', 'Dia')}${salvar('Registrar venda')}</form>`;
  const formPerda = p => `<form class="ed" data-form="perda" data-id="${p.id}">${campo('quantidade', 'Quantos', '1', 'inputmode="decimal" required')}${data('dia', 'Dia')}<span class="full gcampo">${campo('nota', 'O que houve', '', 'maxlength="120" required placeholder="Ex.: usei na barbearia, quebrou, venceu"')}</span>
    <span class="mute full">Sai do estoque e não entra dinheiro.</span>${salvar('Dar baixa')}</form>`;
  const formFazer = q => `<form class="ed" data-form="fazer" data-id="${q.id}">${quem()}${din('valor', 'Recebi (R$)', q.preco, 'required')}${data('dia', 'Dia')}<span class="mute full">O dinheiro entra nas finanças e a parte usada de cada produto sai do estoque. Não toque também em Avulso para este serviço, senão conta duas vezes.</span>${salvar('Registrar')}</form>`;
  const SUB = { comprar: formComprar, vender: formVender, perda: formPerda, fazer: formFazer };

  function cartaoProduto(p) {
    const id = 'p' + p.id, abre = aberto === id, pouco = p.quantidade <= p.minimo, s = p.vende ? G.produto(p.custo, p.preco_mercado, cfg) : null, mal = s && (aviso('', p.preco, s, cfg) || aviso('', p.preco_assinante, s, cfg));
    let h = `<article class="cli" id="g-${id}"><h3><button class="linha" type="button" data-g="abre" data-k="${id}" aria-expanded="${abre}">${foto(p)}<span class="q">${esc(p.nome)}<small>${qtd(p.quantidade)} em estoque · ${p.vende ? (p.preco == null ? 'sem preço ainda' : R(p.preco)) : 'uso da barbearia'}</small></span>${mal ? '<span class="chip full">Abaixo do custo</span>' : pouco ? `<span class="chip full">${p.quantidade ? 'Acabando' : 'Acabou'}</span>` : ''}${SETA}</button></h3>`;
    if (!abre) return h + '</article>';
    h += `<div class="mais"><div class="gdet">${foto(p, 'grande')}<dl><div><dt>Comprei por</dt><dd>${p.custo ? R(cent(p.custo)) : '–'}</dd></div>${p.vende ? `<div><dt>Vendo por</dt><dd>${p.preco == null ? '–' : R(p.preco)}</dd></div><div><dt>Assinante 👑</dt><dd>${p.preco_assinante == null ? '–' : R(p.preco_assinante)}</dd></div>` : ''}</dl></div>
      ${s ? `<h4>Minha sugestão</h4>${quadro(s, p.preco, p.preco_assinante)}` : p.vende ? '<p class="mute gmini">Registre uma compra para ver a sugestão de preço.</p>' : ''}`;
    if (form && form.k === id && SUB[form.t]) h += SUB[form.t](p);
    else h += `<div class="acts">${p.vende && p.quantidade ? bt('form', 'Vender', '', `data-t="vender" data-k="${id}"`) : ''}${bt('form', 'Comprei mais', 'ghost ', `data-t="comprar" data-k="${id}"`)}${bt('form', 'Editar', 'ghost ', `data-t="produto" data-k="${id}"`)}${p.quantidade ? bt('form', 'Usei ou perdi', 'ghost ', `data-t="perda" data-k="${id}"`) : ''}${bt('tirar', 'Tirar da lista', 'ghost ', `data-k="${id}"`)}</div>`;
    return h + '</div></article>';
  }
  function cartaoProc(q) {
    const id = 'q' + q.id, abre = aberto === id, s = G.procedimento(custoDe(q), q.minutos, q.preco_mercado, cfg), mal = aviso('', q.preco, s, cfg) || aviso('', q.preco_assinante, s, cfg);
    const falta = q.itens.map(i => achar(produtos, i.produto_id)).filter(p => p && !p.quantidade);
    let h = `<article class="cli" id="g-${id}"><h3><button class="linha" type="button" data-g="abre" data-k="${id}" aria-expanded="${abre}"><span class="q">${esc(q.nome)}<small>${F.dur(q.minutos)} · gasta ${R(cent(s.material))} · ${q.preco == null ? 'sem preço ainda' : R(q.preco)}</small></span>${mal ? '<span class="chip full">Rever preço</span>' : falta.length ? '<span class="chip full">Falta produto</span>' : ''}${SETA}</button></h3>`;
    if (!abre) return h + '</article>';
    h += `<div class="mais"><ul class="fval">${q.itens.map(i => { const p = achar(produtos, i.produto_id); return p ? `<li><span>${esc(p.nome)} <span class="mute">(um faz ${qtd(i.rende)})</span></span><b>${R(cent(p.custo / i.rende))}</b></li>` : ''; }).join('')}${q.outros ? `<li><span>Descartáveis</span><b>${R(q.outros)}</b></li>` : ''}<li class="t"><span>Gasto em cada atendimento</span><b>${R(cent(s.material))}</b></li></ul>
      <dl class="gprecos"><div><dt>Cobro</dt><dd>${q.preco == null ? '–' : R(q.preco)}</dd></div><div><dt>Assinante 👑</dt><dd>${q.preco_assinante == null ? '–' : R(q.preco_assinante)}</dd></div></dl>
      <h4>Minha sugestão</h4>${quadro(s, q.preco, q.preco_assinante)}`;
    if (form && form.k === id && SUB[form.t]) h += SUB[form.t](q);
    else h += `<div class="acts">${bt('form', 'Fiz este', '', `data-t="fazer" data-k="${id}"`)}${bt('form', 'Editar', 'ghost ', `data-t="proc" data-k="${id}"`)}${bt('tirar', 'Tirar da lista', 'ghost ', `data-k="${id}"`)}</div>`;
    return h + '</div></article>';
  }
  const TIPO = { compra: 'Comprou', inicial: 'Já tinha', venda: 'Vendeu', perda: 'Baixa', procedimento: 'Fez' };
  function telaEstoque() {
    if (form && form.t === 'produto') return formProduto(form.k ? alvo(form.k) : null);
    if (form && form.t === 'proc') return formProc(form.k ? alvo(form.k) : null);
    const vivos = produtos.filter(p => p.ativo), pv = procs.filter(q => q.ativo), fora = [...produtos.filter(p => !p.ativo).map(p => ['p' + p.id, p]), ...procs.filter(q => !q.ativo).map(q => ['q' + q.id, q])];
    const acabando = vivos.filter(p => p.quantidade <= p.minimo).length;
    return `<div class="top"><h1>Estoque</h1><div class="acts">${bt('form', 'Novo produto', '', 'data-t="produto"')}</div></div>
      ${vivos.length ? `<div class="kpis">${kpi(R(cent(vivos.reduce((s, p) => s + p.quantidade * p.custo, 0))), 'parado em produtos')}${kpi(vivos.length, vivos.length === 1 ? 'produto' : 'produtos')}${kpi(acabando, 'acabando ou zerados')}</div>` : ''}
      <div class="lista">${vivos.length ? vivos.map(cartaoProduto).join('') : '<p class="vazio">Nenhum produto ainda. Toque em Novo produto, ponha a foto e quanto pagou, e eu sugiro o preço.</p>'}</div>
      <div class="top gsub"><h2>Procedimentos químicos</h2><div class="acts">${bt('form', 'Novo procedimento', produtos.length ? '' : 'ghost ', 'data-t="proc"')}</div></div>
      <div class="lista">${pv.length ? pv.map(cartaoProc).join('') : '<p class="vazio">Relaxamento, progressiva, luzes, platinado… Diga o que gasta e quanto tempo leva, e eu sugiro o preço.</p>'}</div>
      <details class="boxfid gsub"><summary>Como eu calculo a sugestão</summary><p class="mute">A lei não fixa uma porcentagem máxima de lucro. O que o Código de Defesa do Consumidor proíbe é exigir vantagem manifestamente excessiva e subir o preço sem justa causa (artigo 39, V e X). Por isso comparo com o que cobram por perto. Deixe o preço à vista antes de fazer o serviço.</p>
        <form class="ed" data-form="cfg">${campo('margem', 'Ganho sobre o produto (%)', br(cfg.margem), 'inputmode="decimal" required')}${campo('desconto', 'Desconto do assinante (%)', br(cfg.desconto), 'inputmode="decimal" required')}${campo('taxa', 'Taxa da maquininha (%)', br(cfg.taxa), 'inputmode="decimal" required', 'Deixe 0 se você repassa a taxa ao cliente.')}${din('valor_hora', 'Sua hora na cadeira (R$)', cfg.valor_hora, 'required', 'Corte de R$ 40 em 30 min = R$ 80.')}
        <div class="acts full"><button class="btn sm" type="submit">Salvar</button></div></form></details>
      ${movs.length ? `<details class="boxfid"><summary>Últimos registros</summary><ol class="fhis">${movs.map(m => { const p = achar(produtos, m.produto_id) || achar(procs, m.procedimento_id) || {}; return `<li><time>${E.fmtData(m.dia)}</time><span>${TIPO[m.tipo]} ${m.produto_id ? qtd(Math.abs(m.quantidade)) + ' ' : ''}${esc(p.nome || '')}<small>${esc(m.nota || '')}${m.valor ? `${m.nota ? ' · ' : ''}${R(m.valor)}` : ''}</small></span>${desfazer('estoque', m.id)}</li>`; }).join('')}</ol></details>` : ''}
      ${fora.length ? `<details class="boxfid"><summary>Fora da lista: ${fora.length}</summary><ol class="fhis">${fora.map(([k, x]) => `<li><span>${esc(x.nome)}</span>${bt('voltar', 'Pôr de volta', 'ghost ', `data-k="${k}"`)}</li>`).join('')}</ol></details>` : ''}`;
  }
  const alvo = k => achar(k[0] === 'p' ? produtos : procs, k.slice(1));
  /* desfazer pede um segundo toque no mesmo botão */
  let certeza = '';
  const desfazer = (o, id) => certeza === o + id ? bt('desfazer', 'Confirmar', 'perigo ', `data-o="${o}" data-id="${id}"`) : bt('desfazer', 'Desfazer', 'ghost ', `data-o="${o}" data-id="${id}"`);

  /* ---------- finanças ---------- */
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'], MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const nomeMes = m => `${MESES[+m.slice(5) - 1]} de ${m.slice(0, 4)}`;
  const andar = (m, n) => { const [a, b] = m.split('-').map(Number); return F.iso(new Date(a, b - 1 + n, 1)).slice(0, 7); };
  const CAT = { entrada: ['Gorjeta', 'Serviço', 'Dinheiro que coloquei', 'Outra entrada'], saida: ['Retirada para mim', 'Contas da barbearia', 'Material', 'Equipamento', 'Taxa da maquininha', 'Outra saída'] };
  const redondo = v => { const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= v - 1e-9); };
  function grafico(ms) {
    const passo = redondo(Math.max(40, ...ms.flatMap(m => [+m.entrou, +m.saiu])) / 4), topo = passo * 4, alt = v => `${Math.max(0, v / topo * 100)}%`;
    return `<section class="fbox"><div class="gleg"><h2>Entradas e saídas por mês</h2><span><i class="ent"></i>Entrou</span><span><i class="sai"></i>Saiu</span></div>
      <div class="gchart"><div class="geixo" aria-hidden="true">${[4, 3, 2, 1, 0].map(i => `<span>${(passo * i).toLocaleString('pt-BR')}</span>`).join('')}</div><div class="gplot">${[0, 1, 2, 3, 4].map(i => `<hr style="bottom:${i * 25}%">`).join('')}
      ${ms.map(m => `<button type="button" class="gcol${m.mes === mes ? ' on' : ''}" data-g="mes" data-m="${m.mes}" aria-pressed="${m.mes === mes}" aria-label="${nomeMes(m.mes)}: entrou ${R(m.entrou)}, saiu ${R(m.saiu)}, sobrou ${R(cent(m.entrou - m.saiu))}"><span class="gbar"><i class="ent" style="height:${alt(m.entrou)}"></i><i class="sai" style="height:${alt(m.saiu)}"></i></span></button>`).join('')}<div class="gdica" id="gdica" hidden></div></div>
      <div class="gmeses" aria-hidden="true">${ms.map(m => `<span class="${m.mes === mes ? 'on' : ''}">${MES[+m.mes.slice(5) - 1]}</span>`).join('')}</div></div>
      <details><summary>Ver em números</summary><table class="gtab"><thead><tr><th>Mês</th><th>Entrou</th><th>Saiu</th><th>Sobrou</th></tr></thead><tbody>${ms.map(m => `<tr><th>${MES[+m.mes.slice(5) - 1]}/${m.mes.slice(2, 4)}</th><td>${R(m.entrou)}</td><td>${R(m.saiu)}</td><td>${sinal(m.entrou - m.saiu)}</td></tr>`).join('')}</tbody></table></details></section>`;
  }
  const sinal = v => { v = cent(v); return v < 0 ? '−' + R(-v) : R(v); };
  const porCategoria = (tipo, t) => {
    const s = {}; fin.mov.filter(m => m.tipo === tipo).forEach(m => { s[m.categoria] = (s[m.categoria] || 0) + Number(m.valor); });
    const l = Object.entries(s).sort((a, b) => b[1] - a[1]), max = l.length ? l[0][1] : 1;
    return `<section class="fbox"><h2>${t}</h2>${l.length ? `<ul class="gcat">${l.map(([n, v]) => `<li><span>${esc(n)}</span><b>${R(cent(v))}</b><i class="${tipo === 'entrada' ? 'ent' : 'sai'}" style="width:${v / max * 100}%"></i></li>`).join('')}</ul>` : '<p class="mute">Nada neste mês.</p>'}</section>`;
  };
  const formLanc = t => `<form class="fbox gform" data-form="lanc" data-t="${t}"><h2>${t === 'entrada' ? 'Nova entrada' : 'Nova saída'}</h2><div class="ed">${din('valor', 'Valor (R$)', null, 'required')}${data('dia', 'Dia')}
      <label>Tipo<select name="categoria">${CAT[t].map(c => `<option>${c}</option>`).join('')}</select></label>${campo('descricao', 'Motivo', '', `required maxlength="120" placeholder="${t === 'entrada' ? 'Ex.: caixinha de Natal' : 'Ex.: retirada da semana'}"`)}
      <span class="mute full">${t === 'entrada' ? 'Corte, mensalidade e venda de produto já entram sozinhos. Não lance de novo aqui.' : 'Compra de produto feita pela aba Estoque já entra sozinha.'}</span>${salvar('Lançar')}</div></form>`;
  function telaFinancas() {
    const e = fin.mov.filter(m => m.tipo === 'entrada').reduce((s, m) => s + Number(m.valor), 0), s = fin.mov.filter(m => m.tipo === 'saida').reduce((x, m) => x + Number(m.valor), 0), hoje = E.hojeISO().slice(0, 7);
    const l = form && form.tudo ? fin.mov : fin.mov.slice(0, 15);
    return `<div class="top"><h1>Finanças</h1><div class="acts">${bt('form', 'Entrada', '', 'data-t="entrada"')}${bt('form', 'Saída', 'ghost ', 'data-t="saida"')}</div></div>
      ${form && (form.t === 'entrada' || form.t === 'saida') ? formLanc(form.t) : ''}
      <div class="gmes"><button class="btn ghost sm" type="button" data-g="mes" data-m="${andar(mes, -1)}" aria-label="Mês anterior">‹</button><b aria-live="polite">${nomeMes(mes)}</b><button class="btn ghost sm" type="button" data-g="mes" data-m="${andar(mes, 1)}" aria-label="Próximo mês" ${mes >= hoje ? 'disabled' : ''}>›</button></div>
      <div class="kpis gfin">${kpi(sinal(e - s), 'sobrou no mês')}${kpi(R(cent(e)), 'entrou')}${kpi(R(cent(s)), 'saiu')}${kpi(sinal(+fin.caixa), fin.desde ? `saldo de tudo desde ${E.fmtData(fin.desde)}` : 'saldo de tudo')}</div>
      ${grafico(fin.meses)}
      <div class="fcol">${porCategoria('entrada', 'De onde veio')}${porCategoria('saida', 'Para onde foi')}</div>
      ${ranking()}
      ${telaSumidos()}
      <section class="fbox"><h2>Tudo de ${nomeMes(mes)}</h2>${l.length ? `<ol class="fhis">${l.map(m => `<li class="${m.tipo === 'entrada' ? 'pg' : ''}"><time>${E.fmtData(m.dia).slice(0, 5)}</time><span>${esc(m.descricao)}<small>${esc(m.categoria)}</small></span><b>${m.tipo === 'entrada' ? '+' : '−'} ${R(m.valor)}</b>${m.origem === 'mao' || m.origem === 'estoque' ? desfazer(m.origem, m.ref) : ''}</li>`).join('')}</ol>${fin.mov.length > l.length ? bt('tudo', `Ver todos os ${fin.mov.length}`) : ''}` : '<p class="mute">Nada neste mês.</p>'}
        <small class="mute">A mensalidade só entra depois que você toca em <b>Recebi</b>. Se você absorver a taxa da maquininha em alguma venda, lance em Saída.</small></section>`;
  }

  /* ---------- quem mais gastou e mais veio no ano ---------- */
  let ano = +E.hojeISO().slice(0, 4), ordem = 'gasto', todos = false;
  const buscarRank = async () => {
    if (E.demo) return D.ranking_clientes({ p_ano: ano });
    const r = await E.sb.rpc('ranking_clientes', { p_ano: ano });
    return falta(r.error) ? null : ok(r);          // null = o ranking.sql ainda não rodou
  };
  const vezes = n => `${n} ${n === 1 ? 'visita' : 'visitas'}`;
  function ranking() {
    if (!rank) return '<section class="fbox" id="grank"><h2>Clientes do ano</h2><p class="mute">Falta rodar o arquivo ranking.sql no Supabase para ligar esta parte.</p></section>';
    const v = x => ordem === 'gasto' ? [+x.gasto, x.visitas] : [x.visitas, +x.gasto], nome = x => (achar(clientes, x.id) || {}).nome || 'Cliente';
    const l = rank.lista.filter(x => v(x)[0] > 0).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1] || nome(a).localeCompare(nome(b)));
    /* empate de verdade (mesmo gasto e mesmas visitas) fica no mesmo lugar */
    let lugar = 0; const linhas = l.map((x, i) => { if (!i || v(x).join() !== v(l[i - 1]).join()) lugar = i + 1; return { x, lugar }; });
    const mostra = todos ? linhas : linhas.slice(0, 10), hoje = +E.hojeISO().slice(0, 4);
    const partes = x => [+x.mensalidades && `${R(x.mensalidades)} de mensalidade`, +x.compras && `${R(x.compras)} de produtos e procedimentos`].filter(Boolean).map(t => ' · ' + t).join('');
    return `<section class="fbox" id="grank"><h2>Clientes do ano</h2>
      <div class="gmes"><button class="btn ghost sm" type="button" data-g="ano" data-n="-1" aria-label="Ano anterior" ${ano <= rank.primeiro ? 'disabled' : ''}>‹</button><b aria-live="polite">${ano}</b><button class="btn ghost sm" type="button" data-g="ano" data-n="1" aria-label="Próximo ano" ${ano >= hoje ? 'disabled' : ''}>›</button></div>
      <div class="tabs" role="group" aria-label="Ordenar por"><button type="button" data-g="ordem" data-o="gasto" aria-pressed="${ordem === 'gasto'}" aria-selected="${ordem === 'gasto'}">Mais gastou</button><button type="button" data-g="ordem" data-o="visitas" aria-pressed="${ordem === 'visitas'}" aria-selected="${ordem === 'visitas'}">Mais veio</button></div>
      ${l.length ? `<ol class="grank">${mostra.map(({ x, lugar }) => `<li><a href="#cliente=${esc(x.id)}"><span class="n">${lugar}º</span><span class="q">${esc(nome(x))}${F.club(achar(clientes, x.id)) ? F.COROA : ''}<small>${ordem === 'gasto' ? vezes(x.visitas) : R(x.gasto)}${partes(x)}</small></span><b>${ordem === 'gasto' ? R(x.gasto) : vezes(x.visitas)}</b></a></li>`).join('')}</ol>${linhas.length > mostra.length ? bt('rankTudo', `Ver todos os ${linhas.length}`) : ''}` : `<p class="mute">Ninguém com registro em ${ano} ainda.</p>`}
      <small class="mute">Toque no nome para abrir a ficha.${+rank.sem_nome ? ` ${R(rank.sem_nome)} vieram de atendimentos e vendas sem cadastro, que não entram na lista. Escolha o nome do cliente ao registrar para contar.` : ''}</small></section>`;
  }

  /* ---------- quem sumiu, para chamar de volta ----------
     Conta pela última visita, não pelo total: quem se cadastrou ontem também tem poucas visitas e não está sumido. */
  const ESPERA = 30;                               // chamou e não voltou neste prazo: aparece de novo em "Chamar"
  let sumiu = 30, menos = false, parte = 'chamar';
  const buscarSumidos = async () => {
    if (E.demo) return D.clientes_sumidos();
    const r = await E.sb.rpc('clientes_sumidos');
    return falta(r.error) ? null : ok(r);          // null = rodou a versão antiga do ranking.sql, ou nenhuma
  };
  const passou = d => Math.round((Date.parse(F.dia()) - Date.parse(d)) / 864e5), haDias = n => n < 1 ? 'hoje' : n === 1 ? 'há 1 dia' : `há ${n} dias`;
  const recado = (c, x) => `Oi, ${c.nome.trim().split(' ')[0]}! Aqui é da Enyto Barbearia. ${F.club(c) ? 'Faz um tempo que você não aparece, e sua assinatura está ativa. Venha aproveitar!' : x.visitas ? 'Faz um tempo que você não aparece. Vamos dar um trato no visual?' : 'Vi que você fez seu cadastro e ainda não veio cortar com a gente. Vamos marcar?'} Para entrar na fila ou escolher uma noite: ${new URL('cliente.html', location.href).href}`;
  function telaSumidos() {
    if (!rank) return '';                          // o aviso do ranking.sql já está logo acima
    const topo = '<section class="fbox" id="gsumidos"><h2>Trazer de volta</h2>';
    if (!sumidos) return `${topo}<p class="mute">Falta rodar o arquivo ranking.sql de novo no Supabase: a versão atual liga esta parte.</p></section>`;
    const l = sumidos.map(x => ({ ...x, c: achar(clientes, x.id), dias: passou(x.ultima || x.cadastro), voltou: !!(x.chamado && x.ultima && x.ultima >= x.chamado) })).filter(x => x.c);
    l.forEach(x => { x.parte = x.chamado && !x.voltou && (x.marcado || passou(x.chamado) < ESPERA) ? 'chamados' : !x.marcado && x.dias >= sumiu ? 'chamar' : x.voltou ? 'voltaram' : ''; });
    const de = p => l.filter(x => x.parte === p), nome = (a, b) => a.c.nome.localeCompare(b.c.nome);
    const ord = { chamar: (a, b) => (menos ? a.visitas - b.visitas || b.dias - a.dias : b.dias - a.dias || a.visitas - b.visitas) || nome(a, b), chamados: (a, b) => b.chamado.localeCompare(a.chamado) || nome(a, b), voltaram: (a, b) => b.ultima.localeCompare(a.ultima) || nome(a, b) };
    const veio = x => x.ultima ? `Veio ${haDias(x.dias)} · ${vezes(x.visitas)}` : `Cadastro ${haDias(x.dias)} · ainda não veio`;
    const texto = { chamar: x => veio(x) + (x.chamado ? ` · chamado em ${E.fmtData(x.chamado).slice(0, 5)}, ${x.voltou ? 'voltou e sumiu de novo' : 'não voltou'}` : ''), chamados: x => `Chamado ${haDias(passou(x.chamado))}${x.chamadas > 1 ? ` (${x.chamadas} vezes)` : ''} · ${x.marcado ? `<b>marcou para ${E.fmtData(x.marcado).slice(0, 5)}</b>` : veio(x).toLowerCase()}`, voltaram: x => `Chamado em ${E.fmtData(x.chamado).slice(0, 5)} · voltou em ${E.fmtData(x.ultima).slice(0, 5)}` };
    const zap = x => F.telOk(x.c.telefone) ? `<a class="btn sm" target="_blank" rel="noopener" data-g="chamou" data-id="${esc(x.id)}" href="https://wa.me/55${F.telNum(x.c.telefone)}?text=${encodeURIComponent(recado(x.c, x))}" aria-label="Chamar ${esc(x.c.nome)} no WhatsApp">WhatsApp</a>` : '';
    const botoes = { chamar: x => zap(x) + bt('chamou', 'Já chamei', 'ghost ', `data-id="${esc(x.id)}"`), chamados: x => bt('naoChamei', 'Desfazer', 'ghost ', `data-id="${esc(x.id)}"`), voltaram: () => '' };
    const perto = l.filter(x => !x.marcado && !x.parte).sort((a, b) => b.dias - a.dias)[0];
    const vazio = { chamar: `Ninguém passou de ${sumiu} dias sem vir.${perto ? ` Quem está há mais tempo é ${esc(perto.c.nome)}: ${perto.dias === 1 ? '1 dia' : perto.dias + ' dias'}.` : ''}`, chamados: 'Ninguém esperando resposta. Quem você chamar aparece aqui.', voltaram: 'Quando alguém que você chamou voltar, aparece aqui.' };
    const lista = de(parte).sort(ord[parte]), aba = (p, t) => `<button type="button" data-g="parte" data-p="${p}" aria-pressed="${parte === p}" aria-selected="${parte === p}">${t} (${de(p).length})</button>`;
    const op = (v, t, on) => `<option value="${v}" ${on ? 'selected' : ''}>${t}</option>`;
    return `${topo}<div class="tabs" role="group" aria-label="O que mostrar">${aba('chamar', 'Chamar')}${aba('chamados', 'Já chamei')}${aba('voltaram', 'Voltaram')}</div>
      ${parte === 'chamar' ? `<div class="ed gfil"><label>Sem vir há mais de<select data-fil="dias">${[15, 30, 45, 60, 90].map(n => op(n, `${n} dias`, n === sumiu)).join('')}</select></label><label>Primeiro na lista<select data-fil="ordem">${op('tempo', 'Mais tempo sem vir', !menos)}${op('menos', 'Quem menos veio', menos)}</select></label></div>` : ''}
      ${lista.length ? `<ul class="gsum">${lista.map(x => `<li><a class="q" href="#cliente=${esc(x.id)}">${esc(x.c.nome)}${F.club(x.c) ? F.COROA : ''}<small>${texto[parte](x)}</small></a><div class="acts">${botoes[parte](x)}</div></li>`).join('')}</ul>` : `<p class="mute">${vazio[parte]}</p>`}
      ${parte === 'chamar' ? `<small class="mute">Ao tocar em <b>WhatsApp</b>, a mensagem abre pronta e o cliente passa para <b>Já chamei</b>. Se não voltar em ${ESPERA} dias, ele aparece aqui de novo.</small>` : ''}</section>`;
  }
  const pintarSumidos = foco => { if (!$('gsumidos')) return; $('gsumidos').outerHTML = telaSumidos(); const x = $('gsumidos').querySelector(foco); if (x) x.focus({ preventScroll: true }); };

  /* ---------- ligar tudo ---------- */
  const toast = t => { const x = $('toast'); x.textContent = t; x.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => x.classList.remove('on'), 2800); };
  const el = () => $('gestao');
  const pintar = () => { el().innerHTML = aba === 'financas' ? telaFinancas() : telaEstoque(); calcular(); };
  async function buscar() {
    if (!await G.carregar()) { el().innerHTML = '<p class="vazio">Falta rodar o arquivo gestao.sql no Supabase para ligar esta aba.</p>'; return false; }
    if (aba === 'financas') { const hoje = E.hojeISO().slice(0, 7), fim = mes < andar(hoje, -5) ? andar(mes, 5) : hoje; [fin, rank, sumidos] = await Promise.all([rpc('financas', { p_mes: mes + '-01', p_fim: fim + '-01' }), buscarRank(), buscarSumidos()]); }
    return true;
  }
  let vez = 0;
  async function atualizar() {
    const n = ++vez; el().setAttribute('aria-busy', 'true');
    try { const bom = await buscar(); if (n === vez && bom) pintar(); }
    catch (e) { if (n === vez) el().innerHTML = `<p class="vazio">Não foi possível abrir: ${esc(e.message)}</p>`; }
    if (n === vez) el().removeAttribute('aria-busy');
  }
  /* #estoque e #financas no endereço: o botão voltar do celular funciona */
  G.mostrar = () => {
    const h = location.hash.slice(1), nova = h === 'estoque' || h === 'financas' ? h : '';
    $('vPainel').classList.toggle('na-gestao', !!nova); el().classList.toggle('hide', !nova);
    document.querySelectorAll('#abasPainel a').forEach(a => a.getAttribute('href') === '#' + (nova || (h === 'vouchers' ? h : 'fila')) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    if (nova === aba) return; aba = nova; form = null; aberto = null; certeza = '';
    if (nova) { el().innerHTML = '<p class="vazio" role="status">Abrindo…</p>'; scrollTo(0, 0); atualizar(); } else el().innerHTML = '';
  };
  /* saiu da conta: não deixa dinheiro na tela */
  G.fechar = () => { aba = ''; cfg = PADRAO; produtos = []; procs = []; movs = []; clientes = []; fin = null; rank = null; sumidos = null; if (!E.demo) fotos = {}; vez++; el().innerHTML = ''; };

  const itensDe = f => [...f.querySelectorAll('.gitem')].map(l => ({ produto_id: +l.querySelector('select').value || null, rende: num(l.querySelector('input').value) })).filter(i => i.produto_id);
  /* sugestão ao vivo enquanto ele digita */
  function calcular() {
    const f = el().querySelector('form.gform[data-form=produto], form.gform[data-form=proc]'); if (!f) return;
    const v = n => f[n] ? num(f[n].value) : null, caixa = f.querySelector('[data-sug]'), av = f.querySelector('[data-av]'), p = f.dataset.id && achar(f.dataset.form === 'proc' ? procs : produtos, f.dataset.id);
    let s, vazio;
    if (f.dataset.form === 'produto') {
      f.querySelector('.gvenda').classList.toggle('hide', !f.vende.checked);
      s = G.produto(p ? p.custo : v('unidade'), v('preco_mercado'), cfg); vazio = p ? 'Registre uma compra para ver a sugestão.' : 'Diga quanto pagou para ver a sugestão.';
    } else { s = G.procedimento(material(itensDe(f), v('outros')), +f.minutos.value, v('preco_mercado'), cfg); vazio = 'Diga o tempo e os produtos para ver a sugestão.'; }
    f.sug = s;
    /* só troca se mudou: sair de um campo tocando em "Usar estes preços" não pode apagar o botão no meio do toque */
    const h = s ? `<h4>Minha sugestão</h4>${quadro(s, null, null, true)}` : `<p class="mute gmini">${vazio}</p>`;
    if (caixa.dataset.h !== h) { caixa.innerHTML = h; caixa.dataset.h = h; }
    const novo = v('preco'), subiu = p && p.preco != null && novo > p.preco && p.custo_no_preco != null && p.custo <= p.custo_no_preco + 0.005;
    av.innerHTML = s ? aviso('o cliente', novo, s, cfg) + aviso('o assinante', v('preco_assinante'), s, cfg) + (subiu ? `<p class="gav"><b>Você vai subir de ${R(p.preco)} para ${R(novo)}, e o custo não aumentou.</b> A lei pede um motivo justo para aumentar. Se ele existe, anote.</p>` : '') : '';
  }

  async function fazer(b, fn, msg) {
    if (b) b.disabled = true;
    try { await fn(); } catch (e) { if (b) b.disabled = false; return toast('Erro: ' + e.message); }
    form = null; certeza = ''; novaFoto = null; toast(msg); await atualizar();
  }
  const exige = (f, ...ns) => ns.every(n => { const v = num(f[n].value); if (v != null ? !Number.isNaN(v) : !f[n].required) return true; f[n].focus(); toast('Confira este número'); return false; });

  document.addEventListener('DOMContentLoaded', () => {
    const c = el(); if (!c) return;
    addEventListener('hashchange', () => { if (!$('vPainel').classList.contains('hide')) G.mostrar(); });
    c.addEventListener('input', calcular);
    c.addEventListener('change', async e => {
      const t = e.target, f = t.form;
      if (t.dataset.fil) { if (t.dataset.fil === 'dias') sumiu = +t.value; else menos = t.value === 'menos'; return pintarSumidos(`[data-fil=${t.dataset.fil}]`); }
      if (t.name === 'arquivo' && t.files[0]) {
        try { novaFoto = await reduzir(t.files[0]); const u = URL.createObjectURL(novaFoto); f.querySelector('.gfoto').innerHTML = `<img src="${u}" alt="Foto escolhida">`; } catch (x) { toast(x.message); }
        return;
      }
      /* preço muda com o cliente e a quantidade; ele ainda pode corrigir */
      if (f && f.valor && (t.name === 'cliente' || t.name === 'quantidade') && f.cliente) {
        const x = alvo(form.k), p = ehClub(f.cliente.value) && x.preco_assinante != null ? x.preco_assinante : x.preco, n = f.quantidade ? num(f.quantidade.value) : 1;
        if (p != null && n > 0) f.valor.value = br(p * n);
      }
      calcular();
    });
    c.addEventListener('click', async e => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      const g = b.dataset.g, k = b.dataset.k;
      if (g !== 'desfazer') certeza = '';
      if (g === 'abre') { aberto = aberto === k ? null : k; form = null; pintar(); return $('g-' + k).querySelector('.linha').focus({ preventScroll: true }); }
      if (g === 'form') { form = { t: b.dataset.t, k }; novaFoto = null; pintar(); const f = c.querySelector('form.gform, .mais form'); if (f) { if (f.matches('.gform')) f.scrollIntoView({ block: 'start' }); f.querySelector('input:not([type=file]),select').focus({ preventScroll: true }); } return; }
      if (g === 'fechar') { form = null; novaFoto = null; return pintar(); }
      if (g === 'maisItem') { c.querySelector('[data-itens]').insertAdjacentHTML('beforeend', form.linha({})); return; }
      if (g === 'tiraItem') { b.closest('.gitem').remove(); return calcular(); }
      if (g === 'usar') { const f = b.closest('form'); f.preco.value = br(f.sug.cliente); f.preco_assinante.value = br(f.sug.assinante); return calcular(); }
      if (g === 'ordem' || g === 'rankTudo') { if (g === 'ordem') ordem = b.dataset.o; else todos = true; $('grank').outerHTML = ranking(); const x = $('grank').querySelector(g === 'ordem' ? `[data-o=${ordem}]` : 'li:nth-child(11) a'); if (x) x.focus({ preventScroll: true }); return; }
      if (g === 'ano') {
        const antes = ano; b.disabled = true; ano += +b.dataset.n; todos = false;
        try { rank = await buscarRank(); } catch (x) { ano = antes; b.disabled = false; return toast('Erro: ' + x.message); }
        if ($('grank')) { $('grank').outerHTML = ranking(); const n = $('grank').querySelector(`[data-n="${b.dataset.n}"]:not(:disabled)`); if (n) n.focus({ preventScroll: true }); } return;
      }
      if (g === 'parte') { parte = b.dataset.p; return pintarSumidos(`[data-p=${parte}]`); }
      if (g === 'chamou' || g === 'naoChamei') {     // no link do WhatsApp o toque também abre a conversa
        if (b.matches('button')) b.disabled = true;
        try { await rpc('marcar_chamado', { p_cliente: b.dataset.id, p_chamou: g === 'chamou' }); sumidos = await buscarSumidos(); } catch (x) { b.disabled = false; return toast('Erro: ' + x.message); }
        toast(g === 'chamou' ? 'Anotado em Já chamei' : 'Desfeito'); return pintarSumidos(`[data-p=${parte}]`);
      }
      if (g === 'tudo') { form = { tudo: true }; return pintar(); }
      if (g === 'mes') { mes = b.dataset.m; form = null; const col = b.matches('.gcol'); await atualizar(); const x = col && c.querySelector('.gcol.on'); if (x) x.focus({ preventScroll: true }); return; }
      if (g === 'tirar') { aberto = null; return fazer(b, () => rpc('gestao_tirar', { p_que: k[0] === 'p' ? 'produto' : 'procedimento', p_id: +k.slice(1) }), 'Saiu da lista'); }
      if (g === 'voltar') return fazer(b, async () => { const x = alvo(k); if (E.demo) x.ativo = true; else ok(await E.sb.from(k[0] === 'p' ? 'produtos' : 'procedimentos').update({ ativo: true }).eq('id', x.id)); }, 'De volta na lista');
      if (g === 'desfazer') {
        const o = b.dataset.o, id = +b.dataset.id;
        if (certeza !== o + id) { const abertas = [...c.querySelectorAll('details')].map(d => d.open); certeza = o + id; pintar(); c.querySelectorAll('details').forEach((d, i) => { d.open = abertas[i]; }); c.querySelector(`[data-o="${o}"][data-id="${id}"]`).focus({ preventScroll: true }); return; }
        return fazer(b, async () => { if (o === 'estoque') return rpc('estoque_desfazer', { p_id: id }); if (E.demo) return D.apagarLanc(id); ok(await E.sb.from('lancamentos').delete().eq('id', id)); }, 'Desfeito');
      }
    });
    c.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target, t = f.dataset.form, id = +f.dataset.id || null, b = f.querySelector('[type=submit]'), v = n => num(f[n].value), txt = n => f[n].value.trim();
      const x = id && achar(t === 'proc' || t === 'fazer' ? procs : produtos, id), pessoa = f.cliente && f.cliente.value && f.cliente.value !== 'club' ? f.cliente.value : null;
      if (t === 'produto') {
        if (!txt('nome')) return f.nome.focus();
        if (!exige(f, 'minimo', 'preco', 'preco_assinante', 'preco_mercado', ...(x ? [] : ['quantidade', 'unidade']))) return;
        const p = { nome: txt('nome'), vende: f.vende.checked, minimo: v('minimo'), preco: v('preco'), preco_assinante: v('preco_assinante'), preco_mercado: v('preco_mercado') || null };
        return fazer(b, async () => {
          const nova = novaFoto ? await guardarFoto(novaFoto) : null, velha = nova && x ? x.foto : null; if (nova) p.foto = nova;
          try {
            if (!x) { const n = await rpc('produto_criar', { p, p_quantidade: v('quantidade'), p_total: cent(v('quantidade') * v('unidade')), p_dia: f.dia.value, p_no_caixa: f.caixa.checked }); aberto = 'p' + n; }
            else if (E.demo) { if (p.preco !== x.preco) x.custo_no_preco = x.custo; Object.assign(x, p); }
            else ok(await E.sb.from('produtos').update(p).eq('id', id));
          } catch (erro) { await apagarFoto(nova); throw erro; }
          await apagarFoto(velha);
        }, 'Produto salvo');
      }
      if (t === 'proc') {
        if (!txt('nome')) return f.nome.focus();
        if (!exige(f, 'outros', 'preco', 'preco_assinante', 'preco_mercado')) return;
        const itens = itensDe(f), ruim = itens.find(i => !(i.rende > 0));
        if (ruim) return toast('Diga quantos atendimentos cada produto faz');
        if (new Set(itens.map(i => i.produto_id)).size < itens.length) return toast('O mesmo produto está duas vezes');
        return fazer(b, async () => { const n = await rpc('procedimento_salvar', { p: { id, nome: txt('nome'), minutos: +f.minutos.value, outros: v('outros') || 0, preco: v('preco'), preco_assinante: v('preco_assinante'), preco_mercado: v('preco_mercado') || null, itens } }); aberto = 'q' + n; }, 'Procedimento salvo');
      }
      if (t === 'comprar') { if (exige(f, 'quantidade', 'unidade')) fazer(b, () => rpc('estoque_comprar', { p_produto: id, p_quantidade: v('quantidade'), p_total: cent(v('quantidade') * v('unidade')), p_dia: f.dia.value, p_no_caixa: f.caixa.checked }), 'Compra no estoque'); return; }
      if (t === 'vender') { if (exige(f, 'quantidade', 'valor')) fazer(b, () => rpc('estoque_baixar', { p_produto: id, p_tipo: 'venda', p_quantidade: v('quantidade'), p_valor: v('valor'), p_dia: f.dia.value, p_cliente: pessoa }), `Venda registrada: ${R(v('valor'))}`); return; }
      if (t === 'perda') { if (exige(f, 'quantidade')) fazer(b, () => rpc('estoque_baixar', { p_produto: id, p_tipo: 'perda', p_quantidade: v('quantidade'), p_valor: null, p_dia: f.dia.value, p_nota: txt('nota') }), 'Baixa registrada'); return; }
      if (t === 'fazer') { if (exige(f, 'valor')) fazer(b, () => rpc('procedimento_fazer', { p_procedimento: id, p_valor: v('valor'), p_dia: f.dia.value, p_cliente: pessoa }), `${x.nome}: ${R(v('valor'))}`); return; }
      if (t === 'cfg') { if (!exige(f, 'margem', 'desconto', 'taxa', 'valor_hora')) return; const n = { margem: v('margem'), desconto: v('desconto'), taxa: v('taxa'), valor_hora: v('valor_hora') }; if (n.desconto > 90 || n.taxa > 30) return toast('Confira as porcentagens'); return fazer(b, async () => { if (E.demo) Object.assign(D.cfg, n); else ok(await E.sb.from('gestao_config').update(n).eq('id', 1)); }, 'Regras salvas'); }
      if (t === 'lanc') {
        if (!exige(f, 'valor')) return; if (!v('valor')) return toast('Confira o valor'); if (!txt('descricao')) return f.descricao.focus();
        const n = { tipo: f.dataset.t, categoria: f.categoria.value, descricao: txt('descricao'), valor: v('valor'), dia: f.dia.value };
        return fazer(b, async () => { if (E.demo) D.lanc(n); else ok(await E.sb.from('lancamentos').insert(n)); mes = n.dia.slice(0, 7); }, 'Lançado');
      }
    });
    /* leitura do gráfico ao passar o dedo, o mouse ou o teclado */
    const mostra = e => {
      const b = e.target.closest && e.target.closest('.gcol'), d = $('gdica'); if (!d) return;
      if (!b) { d.hidden = true; return; }
      const m = fin.meses.find(x => x.mes === b.dataset.m); d.replaceChildren();
      [[nomeMes(m.mes), ''], [R(m.entrou), 'ent', 'entrou'], [R(m.saiu), 'sai', 'saiu'], [sinal(m.entrou - m.saiu), '', 'sobrou']].forEach(([v, cor, r]) => { const l = document.createElement('div'); if (cor) { const i = document.createElement('i'); i.className = cor; l.append(i); } const s = document.createElement(r ? 'b' : 'span'); s.textContent = v; l.append(s, r ? ' ' + r : ''); d.append(l); });
      d.hidden = false; const x = b.offsetLeft + b.offsetWidth / 2, w = d.offsetWidth / 2; d.style.left = Math.min(Math.max(x, w), b.parentElement.clientWidth - w) + 'px';
    };
    c.addEventListener('pointerover', mostra); c.addEventListener('focusin', mostra); c.addEventListener('pointerleave', () => { const d = $('gdica'); if (d) d.hidden = true; });
  });

  /* ---------- demonstração: as mesmas regras do gestao.sql, com dados de exemplo ---------- */
  function demo() {
    const dia = n => F.iso(new Date(Date.now() - n * 864e5)), noite = d => F.iso(new Date(new Date(d) - 4 * 36e5));
    const pote = (cor, tampa) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#e9efec"/><rect x="26" y="46" width="68" height="48" rx="8" fill="${cor}"/><rect x="22" y="30" width="76" height="20" rx="5" fill="${tampa}"/><rect x="36" y="60" width="48" height="20" rx="3" fill="#fff" opacity=".85"/></svg>`);
    Object.assign(fotos, { d1: pote('#1b2a22', '#0b7a40'), d2: pote('#7a4a22', '#2b1a0c'), d3: pote('#d9e4ee', '#46607a') });
    const P = (id, nome, quantidade, custo, preco, pa, x = {}) => ({ id, nome, vende: true, foto: null, quantidade, minimo: 2, custo, preco, preco_assinante: pa, preco_mercado: null, custo_no_preco: custo, ativo: true, ...x });
    const d = {
      cfg: { ...PADRAO }, seq: 100, lancs: [],
      produtos: [P(1, 'Pomada modeladora', 8, 20, 36, 32, { foto: 'd1', preco_mercado: 40 }), P(2, 'Óleo para barba', 2, 18, 18, 16, { foto: 'd2' }), P(3, 'Creme relaxante', 0.7, 60, null, null, { vende: false, foto: 'd3', minimo: 0.5 }), P(4, 'Pó descolorante', 1, 45, null, null, { vende: false, minimo: 0.5 })],
      procs: [{ id: 1, nome: 'Relaxamento', minutos: 45, outros: 2, preco: 70, preco_assinante: 63, preco_mercado: null, ativo: true, itens: [{ produto_id: 3, rende: 10 }] }, { id: 2, nome: 'Platinado', minutos: 120, outros: 5, preco: 120, preco_assinante: 110, preco_mercado: null, ativo: true, itens: [{ produto_id: 4, rende: 4 }] }],
      movs: []
    };
    const mov = m => { const n = { id: ++d.seq, quantidade: 0, valor: 0, custo: 0, ...m }; d.movs.unshift(n); return n; };
    const conf = x => { if (!x || x > E.hojeISO()) throw new Error('Confira a data: não pode ser no futuro'); };
    d.lanc = l => { conf(l.dia); d.lancs.unshift({ id: ++d.seq, ...l }); };
    d.apagarLanc = id => { d.lancs = d.lancs.filter(l => l.id !== id); };
    d.estoque_comprar = a => {
      conf(a.p_dia); if (!(a.p_quantidade > 0)) throw new Error('Confira a quantidade e o valor pago'); const p = achar(d.produtos, a.p_produto), antes = p.custo;
      p.custo = (p.quantidade * p.custo + a.p_total) / (p.quantidade + a.p_quantidade); p.quantidade += a.p_quantidade;
      mov({ tipo: a.p_no_caixa ? 'compra' : 'inicial', produto_id: p.id, quantidade: a.p_quantidade, valor: a.p_no_caixa ? a.p_total : 0, custo: a.p_total, custo_antes: antes, dia: a.p_dia });
    };
    d.produto_criar = a => { conf(a.p_dia); const p = P(++d.seq, a.p.nome, 0, 0, null, null, a.p); d.produtos.push(p); if (a.p_quantidade > 0) d.estoque_comprar({ ...a, p_produto: p.id }); p.custo_no_preco = p.custo; return p.id; };
    d.estoque_baixar = a => {
      conf(a.p_dia); const p = achar(d.produtos, a.p_produto); if (!(a.p_quantidade > 0)) throw new Error('Confira a quantidade'); if (a.p_quantidade > p.quantidade) throw new Error(`Só há ${qtd(p.quantidade)} em estoque`);
      p.quantidade -= a.p_quantidade; mov({ tipo: a.p_tipo, produto_id: p.id, quantidade: -a.p_quantidade, valor: a.p_tipo === 'venda' ? a.p_valor : 0, custo: a.p_quantidade * p.custo, dia: a.p_dia, cliente_id: a.p_cliente, nota: a.p_nota });
    };
    d.procedimento_salvar = ({ p }) => { const q = p.id && achar(d.procs, p.id); if (q) { Object.assign(q, p); return q.id; } const n = { ...p, id: ++d.seq, ativo: true }; d.procs.push(n); return n.id; };
    d.procedimento_fazer = a => {
      conf(a.p_dia); const q = achar(d.procs, a.p_procedimento), usos = q.itens.map(i => { const p = achar(d.produtos, i.produto_id), u = Math.min(1 / i.rende, p.quantidade); p.quantidade = p.quantidade - u < 0.001 ? 0 : p.quantidade - u; return [p, u]; });
      mov({ tipo: 'procedimento', procedimento_id: q.id, valor: a.p_valor, dia: a.p_dia, cliente_id: a.p_cliente, usos });
    };
    d.estoque_desfazer = ({ p_id }) => {
      const m = achar(d.movs, p_id); if (!m) return; const p = achar(d.produtos, m.produto_id);
      if (m.tipo === 'compra' || m.tipo === 'inicial') { const r = p.quantidade - m.quantidade; if (r < -1e-9) throw new Error('Parte desta compra já foi vendida ou usada. Desfaça as vendas primeiro'); p.custo = r > 0 ? Math.max(0, (p.quantidade * p.custo - m.custo) / r) : m.custo_antes || 0; p.quantidade = Math.max(0, r); }
      else if (p) p.quantidade -= m.quantidade; else (m.usos || []).forEach(([x, u]) => { x.quantidade += u; });
      d.movs.splice(d.movs.indexOf(m), 1);
    };
    d.gestao_tirar = ({ p_que, p_id }) => { achar(p_que === 'produto' ? d.produtos : d.procs, p_id).ativo = false; };
    const tudoDemo = () => {
      const K = E.ficha, B = E.demoDB, t = [], nome = id => (B.clientes.find(c => c.id === id) || { nome: 'Cliente' }).nome, põe = (dia, tipo, categoria, descricao, valor, origem, ref, cliente) => { if (valor > 0) t.push({ dia, tipo, categoria, descricao, valor, origem, ref, cliente }); };
      B.usos.filter(u => u.tipo === 'avulso').forEach(u => põe(noite(u.data), 'entrada', 'Serviços avulsos', `${nome(u.cliente_id)}${u.pessoa ? ` (${u.pessoa})` : ''}: ${u.servico.replace(/ \(R\$ [\d.,]+\)$/, '')}`, K.valor(u), 'visita', u.id, u.cliente_id));
      B.presencas.filter(p => !p.cliente_id && !p.acompanha && p.status === 'atendido').forEach(p => põe(F.dia(), 'entrada', 'Serviços avulsos', `${p.nome}: ${F.oQue(p)}`, p.valor ?? F.VALOR[p.servico], 'fila', p.id));
      B.clientes.forEach(c => { const g = B.pagamentos.filter(x => x.cliente_id === c.id && x.status === 'pago'), av = g.filter(x => !F.PAGAR[x.tipo].plano).sort((a, b) => b.pago_em.localeCompare(a.pago_em));
        g.filter(x => F.PAGAR[x.tipo].plano).forEach(x => põe(x.pago_em, 'entrada', 'Mensalidades', `${c.nome}: mensalidade`, x.valor, 'pagamento', x.id, c.id));
        av.slice(0, Math.max(0, av.length - B.usos.filter(u => u.cliente_id === c.id && u.tipo === 'avulso').length)).forEach(x => põe(x.pago_em, 'entrada', 'Serviços avulsos', `${c.nome}: pagou adiantado pelo site`, x.valor, 'pagamento', x.id, c.id)); });
      d.movs.forEach(m => { const x = achar(d.produtos, m.produto_id) || achar(d.procs, m.procedimento_id), q = Math.abs(m.quantidade); põe(m.dia, m.tipo === 'compra' ? 'saida' : 'entrada', { compra: 'Compra de produtos', venda: 'Venda de produtos' }[m.tipo] || 'Procedimentos', `${x.nome}${m.tipo === 'compra' || q > 1 ? ` (${qtd(q)})` : ''}${m.cliente_id ? ': ' + nome(m.cliente_id) : ''}`, m.valor, 'estoque', m.id, m.cliente_id); });
      d.lancs.forEach(l => põe(l.dia, l.tipo, l.categoria, l.descricao, l.valor, 'mao', l.id));
      return t.sort((a, b) => b.dia.localeCompare(a.dia));
    };
    d.ranking_clientes = ({ p_ano }) => {
      const B = E.demoDB, y = String(p_ano), t = tudoDemo().filter(m => m.tipo === 'entrada' && m.origem !== 'mao'), doAno = t.filter(m => m.dia.startsWith(y)), soma = l => l.reduce((s, m) => s + m.valor, 0);
      const noites = id => [...new Set([...B.usos.filter(u => u.cliente_id === id).map(u => noite(u.data)), ...d.movs.filter(m => m.tipo === 'procedimento' && m.cliente_id === id).map(m => m.dia)])];
      const lista = B.clientes.map(c => { const g = doAno.filter(m => m.cliente === c.id), n = noites(c.id).filter(x => x.startsWith(y)).sort(); return { id: c.id, gasto: soma(g), mensalidades: soma(g.filter(m => m.categoria === 'Mensalidades')), compras: soma(g.filter(m => m.origem === 'estoque')), visitas: n.length, ultima: n[n.length - 1] || null }; }).filter(x => x.gasto || x.visitas);
      return { lista, sem_nome: soma(doAno.filter(m => !m.cliente)), primeiro: Math.min(p_ano, ...t.map(m => +m.dia.slice(0, 4))) };
    };
    d.chamados = [];
    d.marcar_chamado = ({ p_cliente, p_chamou }) => {
      const dele = d.chamados.filter(x => x.id === p_cliente).sort((a, b) => b.dia.localeCompare(a.dia));
      if (!p_chamou) d.chamados = d.chamados.filter(x => x !== dele[0]); else if (!dele.length || dele[0].dia !== F.dia()) d.chamados.push({ id: p_cliente, dia: F.dia() });
    };
    d.clientes_sumidos = () => E.demoDB.clientes.filter(c => !c.desativado_em).map(c => {
      const B = E.demoDB, n = [...new Set([...B.usos.filter(u => u.cliente_id === c.id).map(u => noite(u.data)), ...d.movs.filter(m => m.tipo === 'procedimento' && m.cliente_id === c.id).map(m => m.dia)])].sort(), h = d.chamados.filter(x => x.id === c.id).map(x => x.dia).sort();
      const m = [...B.presencas.map(p => ({ dia: F.dia(), ...p })), ...B.futuras].filter(p => p.cliente_id === c.id && p.status === 'confirmado').map(p => p.dia).sort();
      return { id: c.id, visitas: n.length, ultima: n[n.length - 1] || null, cadastro: noite(c.criado_em), marcado: m[0] || null, chamado: h[h.length - 1] || null, chamadas: h.length };
    });
    G.comprasDemo = id => d.movs.filter(m => m.cliente_id === id).map(m => ({ ...m, produto: achar(d.produtos, m.produto_id), procedimento: achar(d.procs, m.procedimento_id) }));
    d.financas = ({ p_mes, p_fim }) => {
      const t = tudoDemo();
      const soma = (l, x) => l.filter(m => m.tipo === x).reduce((s, m) => s + m.valor, 0), fim = p_fim.slice(0, 7);
      return { mov: t.filter(m => m.dia.startsWith(p_mes.slice(0, 7))), meses: [5, 4, 3, 2, 1, 0].map(i => { const k = andarDemo(fim, -i), l = t.filter(m => m.dia.startsWith(k)); return { mes: k, entrou: soma(l, 'entrada'), saiu: soma(l, 'saida') }; }), caixa: soma(t, 'entrada') - soma(t, 'saida'), desde: t.length ? t[t.length - 1].dia : null };
    };
    const andarDemo = (m, n) => { const [a, b] = m.split('-').map(Number); return F.iso(new Date(a, b - 1 + n, 1)).slice(0, 7); };
    /* seis meses de exemplo */
    mov({ tipo: 'compra', produto_id: 1, quantidade: 10, valor: 200, custo: 200, dia: dia(16) });
    mov({ tipo: 'compra', produto_id: 2, quantidade: 4, valor: 72, custo: 72, dia: dia(48) });
    mov({ tipo: 'venda', produto_id: 1, quantidade: -2, valor: 64, custo: 40, dia: dia(6), cliente_id: 'd1' });
    mov({ tipo: 'venda', produto_id: 2, quantidade: -2, valor: 36, custo: 36, dia: dia(35) });
    mov({ tipo: 'procedimento', procedimento_id: 1, valor: 70, custo: 8, dia: dia(4), cliente_id: 'd4', usos: [] });
    [[1, 'saida', 'Retirada para mim', 'Retirada da semana', 60], [30, 'saida', 'Equipamento', 'Máquina de acabamento', 180], [45, 'entrada', 'Serviço', 'Cortes da semana', 240], [75, 'entrada', 'Serviço', 'Cortes da semana', 200], [78, 'saida', 'Material', 'Lâminas e capas', 90], [106, 'entrada', 'Serviço', 'Cortes da semana', 160], [135, 'entrada', 'Serviço', 'Cortes da semana', 200], [137, 'saida', 'Contas da barbearia', 'Luz', 80], [165, 'entrada', 'Serviço', 'Cortes da semana', 120]]
      .forEach(([n, tipo, categoria, descricao, valor]) => d.lanc({ tipo, categoria, descricao, valor, dia: dia(n) }));
    /* quem sumiu, quem já foi chamado e quem voltou */
    const some = (id, nome, tel, visitas, cadastro, x = {}) => {
      E.demoDB.clientes.push({ id, nome, telefone: tel, plano: null, inicio: null, ativo: false, pago_ate: null, nascimento: null, email: id + '@exemplo.com', criado_em: new Date(Date.now() - cadastro * 864e5).toISOString(), ...x });
      visitas.forEach((n, i) => E.demoDB.usos.push({ id: `${id}-${i}`, cliente_id: id, tipo: x.plano ? 'plano' : 'avulso', servico: 'Corte', data: new Date(Date.now() - n * 864e5).toISOString() }));
    };
    some('s1', 'Bruno Carvalho', '(11) 95555-0105', [62, 78, 95], 100);
    some('s2', 'Tiago Nunes', '(11) 95555-0106', [41], 45);
    some('s3', 'André Melo', '(11) 95555-0107', [34, 41], 50, { plano: 'corte', inicio: dia(50), ativo: true });
    some('s4', 'Caio Ramos', '', [], 38);
    some('s5', 'Felipe Duarte', '(11) 95555-0109', [52, 70], 80);
    some('s6', 'Marcelo Reis', '(11) 95555-0110', [3, 48, 66], 90);
    d.chamados.push({ id: 's5', dia: dia(5) }, { id: 's6', dia: dia(8) });
    return d;
  }
})();
