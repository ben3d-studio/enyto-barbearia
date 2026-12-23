/* Enyto Club: vencimento, atraso, regulamento e perguntas frequentes. Usado por cliente.html e admin.html */
(function () {
  const E = window.EnytoApp, F = E.fila, A = E.assinatura = {}, D = E.demoDB;
  A.VERSAO = '2026-12b';             // mude junto com o texto do regulamento.html: todos confirmam de novo
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  const semBanco = e => !!e && /PGRST202|PGRST205|42P01|42883/.test(e.code || '');

  A.tolera = c => F.soma(c.pago_ate, F.TOLERA);
  /* aviso para o cliente. Vazio quando está tudo em dia */
  A.aviso = c => {
    const s = F.situacao(c), wa = t => `<a class="btn ghost sm" target="_blank" rel="noopener" href="${E.wa(`Olá! Sou ${c.nome}. ${t}`)}">Falar com o barbeiro</a>`;
    if (s === 'aberta') return `<div class="avisop"><b>${c.pago_ate === F.dia() ? 'Sua mensalidade vence hoje' : `Sua mensalidade venceu em ${E.fmtData(c.pago_ate)}`}</b><p>Você usa o plano normalmente até ${E.fmtData(A.tolera(c))}. Se já pagou, é só esperar o barbeiro confirmar aqui.</p>${wa('Quero falar sobre a mensalidade do Enyto Club.')}</div>`;
    if (s === 'suspensa') return `<div class="avisop forte"><b>Sua assinatura está em atraso</b><p>A mensalidade venceu em ${E.fmtData(c.pago_ate)}. O uso do plano e a preferência na fila voltam assim que o pagamento for confirmado. A data de renovação não muda.</p>${wa('Quero regularizar minha assinatura do Enyto Club.')}</div>`;
    if (s === 'pausada') return `<div class="avisop"><b>Sua assinatura está pausada</b><p>Enquanto isso, os atendimentos são avulsos.</p>${wa('Quero reativar minha assinatura do Enyto Club.')}</div>`;
    return '';
  };

  A.FAQ = [
    ['Quantas vezes posso usar?', 'São 4 atendimentos por ciclo, no máximo 1 por dia. Use nas semanas que quiser. No Plano Combo, corte + barba conta como 1 uso.'],
    ['Se sobrar, passa para o outro mês?', 'Não. O que não for usado até o fim do ciclo não acumula nem vira dinheiro.'],
    ['Quando renova?', 'Todo mês, no mesmo dia em que você assinou. Exemplo: assinou no dia 10, renova todo dia 10, e tem até o dia 15 para pagar. Depois do dia 15, o plano fica suspenso até o pagamento, e a próxima renovação continua no dia 10.'],
    ['E se eu atrasar o pagamento?', 'Você tem 5 dias corridos com uso normal. Depois, o plano fica suspenso até o pagamento ser confirmado. A data de renovação continua a mesma.'],
    ['Tenho horário marcado?', 'Não. O atendimento é pela fila da noite, e o assinante tem preferência: o barbeiro pode adiantar o lugar dele.'],
    ['Entrei na fila e não vou poder ir. Perco um uso?', 'Não. Saia da fila pelo site. O uso só é descontado quando o atendimento acontece.'],
    ['Posso cancelar?', 'Pode, quando quiser e sem multa. Se o ciclo estiver pago, você usa até o fim dele.'],
    ['Outra pessoa pode usar meu plano?', 'Não. A assinatura é pessoal. Para vir com a família, fale com o barbeiro.']
  ];
  A.faq = () => `<h3>Perguntas frequentes</h3>${A.FAQ.map(([p, r]) => `<details><summary>${p}</summary><p>${r}</p></details>`).join('')}<a class="btn ghost sm" href="regulamento.html" target="_blank" rel="noopener">Ler o regulamento completo</a>`;

  /* o que o cliente confirma antes de assinar */
  A.termo = (plano, jaAssina) => {
    const P = E.PLANOS[plano], dia = new Date().getDate();
    return `<h4>${jaAssina ? 'Confirme as regras do seu plano' : `Antes de assinar o ${E.esc(P.nome)}`}</h4>
      <ul><li><b>${P.valor} por mês</b>, com cobrança automática${jaAssina ? '' : ` todo dia ${dia}, se você assinar hoje`}.</li><li>4 usos por ciclo, no máximo 1 por dia. O que sobra não acumula.</li><li>Atraso: 5 dias de tolerância. Depois, o uso fica suspenso até o pagamento.</li><li>Cancele quando quiser, sem multa.</li></ul>
      <a href="regulamento.html" target="_blank" rel="noopener">Ler o regulamento completo</a>
      <label class="aceito"><input type="checkbox" id="ckAceito" data-plano="${plano}"> <span>Li e concordo com o regulamento e autorizo a cobrança recorrente.</span></label>`;
  };

  /* termos de quem não é assinante: aceita uma vez, ao entrar na fila. Mudou o texto, mude a data: todos aceitam de novo */
  A.TERMOS = '2026-12-23';
  A.faltaTermo = (lista, c) => !!lista && ['avulso', 'pausada'].includes(F.situacao(c)) && !lista.some(a => a.cliente_id === c.id && a.plano === 'avulso' && a.versao === A.TERMOS);
  A.termoAvulso = aberto => `<div class="termo"><h4>Termos da barbearia</h4>
      <ul><li><b>Assinante do Enyto Club tem preferência na fila.</b> O barbeiro pode chamar um assinante antes de você, mesmo que ele chegue depois.</li><li>O atendimento é por ordem de chegada, sem horário marcado.</li><li>Não vai poder vir? Saia da fila pelo site. Se for chamado e não estiver, você perde a vez.</li></ul>
      <details class="saiba" ${aberto ? 'open' : ''}><summary>Saiba mais: ser assinante</summary><ul>
        <li><b>Preferência na fila</b>, com a coroa ${F.COROA.trim()} ao lado do nome.</li>
        <li><b>Desconto:</b> o corte sai por R$ 30 em vez de ${F.PRECO.corte}, e o corte + barba por R$ 37,50 em vez de ${F.PRECO.combo}, usando os 4 do mês.</li>
        <li><b>Voucher para dar a um amigo</b>, com desconto no primeiro atendimento dele.</li>
        <li><b>Cancela quando quiser</b>, sem multa.</li></ul>
        <a href="index.html#club">Conhecer os planos</a></details></div>`;

  /* null = o banco ainda não tem o assinatura.sql: ninguém fica travado */
  A.aceites = async id => {
    if (E.demo) return D.aceites.filter(a => !id || a.cliente_id === id);
    let q = E.sb.from('aceites').select('*').order('criado_em', { ascending: false });
    if (id) q = q.eq('cliente_id', id);
    const r = await q;
    return semBanco(r.error) ? null : ok(r);
  };
  A.aceitou = (lista, id, plano) => (lista || []).find(a => a.cliente_id === id && a.plano === plano && a.versao === A.VERSAO);
  A.aceitar = async (id, plano) => {
    if (E.demo) return void D.aceites.push({ cliente_id: id, plano, versao: plano === 'avulso' ? A.TERMOS : A.VERSAO, criado_em: new Date().toISOString() });
    const r = await E.sb.rpc('aceitar_regulamento', { p_plano: plano, p_versao: plano === 'avulso' ? A.TERMOS : A.VERSAO });
    if (!semBanco(r.error)) ok(r);
  };
  A.receber = async (c, data) => {
    if (!E.demo) return ok(await E.sb.rpc('receber_mensalidade', { p_cliente: c.id, p_data: data }));
    D.pagamentos.push({ id: Date.now(), cliente_id: c.id, tipo: 'plano_' + c.plano, valor: F.PAGAR['plano_' + c.plano].valor, status: 'pago', pago_em: data, criado_em: new Date().toISOString() });
    F.renovarDemo(c, c.plano, data);
  };
  if (E.demo) D.aceites = [{ cliente_id: 'd1', plano: 'combo', versao: A.VERSAO, criado_em: new Date(Date.now() - 12 * 864e5).toISOString() }];
})();
