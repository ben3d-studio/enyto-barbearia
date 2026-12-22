/**
 * Enyto Club → Google Agenda
 * Cada cliente que entrar na fila vira um evento das 20h às 21h na agenda
 * da barbearia. A cor mostra a situação:
 *   verde   = está na fila
 *   amarelo = marcou a noite e ainda não confirmou que vem
 *   cinza   = atendido
 * Se o cliente desistir, faltar ou você tirar da fila, o evento some.
 *
 * Como instalar: veja o LEIA-ME.md, parte "Google Agenda".
 */

const AGENDA_ID = 'primary';   // 'primary' = agenda principal do e-mail da barbearia
const HORA_INICIO = 20;        // 20h
const DURACAO_MIN = 60;        // 1 hora
const LINK_PAINEL = 'https://barbeariadoenyto.com.br/admin.html';

function sincronizar() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('SUPABASE_URL');
  const chave = props.getProperty('SUPABASE_SERVICE_KEY');
  if (!url || !chave) throw new Error('Configure SUPABASE_URL e SUPABASE_SERVICE_KEY nas Propriedades do script.');

  const hoje = Utilities.formatDate(new Date(), 'America/Recife', 'yyyy-MM-dd');
  const lista = api_(url, chave, 'GET',
    `/rest/v1/presencas?dia=gte.${hoje}&select=id,dia,status,aceito,evento_id,criado_em,nome,servico,clientes(nome,telefone,plano,ativo)&order=ordem`);
  const agenda = CalendarApp.getCalendarById(AGENDA_ID === 'primary' ? Session.getEffectiveUser().getEmail() : AGENDA_ID)
    || CalendarApp.getDefaultCalendar();

  const posicao = {};
  lista.filter(p => p.status === 'confirmado' || p.status === 'atendido')
       .forEach((p, i, arr) => { posicao[p.id] = arr.filter(x => x.dia === p.dia).indexOf(p) + 1; });

  const vivos = new Set();
  lista.forEach(p => {
    const c = p.clientes || {};
    let ev = null;
    if (p.evento_id) { try { ev = agenda.getEventById(p.evento_id); } catch (e) { ev = null; } }

    // desistiu, faltou ou foi recusado: tira da agenda
    if (p.status === 'faltou' || p.status === 'recusado') {
      if (ev) ev.deleteEvent();
      if (p.evento_id) api_(url, chave, 'PATCH', `/rest/v1/presencas?id=eq.${p.id}`, { evento_id: null });
      return;
    }

    const plano = c.ativo && c.plano ? (c.plano === 'combo' ? 'Plano Combo' : 'Plano Corte') : 'Avulso';
    const sit = p.status === 'atendido' ? 'atendido' : p.aceito ? 'confirmado' : 'CONFIRMAR';
    const titulo = `${posicao[p.id] || ''}º ${c.nome || p.nome || 'Cliente'} · ${plano}` + (sit === 'CONFIRMAR' ? ' · confirmar' : '');
    const servico = { corte: 'Corte', combo: 'Corte + barba', barba: 'Barba' }[p.servico];
    const desc = [`Situação: ${sit}`, servico ? `Serviço: ${servico}` : '', `WhatsApp: ${c.telefone || '-'}`, LINK_PAINEL ? `Painel: ${LINK_PAINEL}` : ''].filter(Boolean).join('\n');
    const cor = sit === 'atendido' ? CalendarApp.EventColor.GRAY : sit === 'confirmado' ? CalendarApp.EventColor.GREEN : CalendarApp.EventColor.YELLOW;

    if (!ev) {
      const ini = new Date(`${p.dia}T${String(HORA_INICIO).padStart(2, '0')}:00:00-03:00`);
      const fim = new Date(ini.getTime() + DURACAO_MIN * 60000);
      ev = agenda.createEvent(titulo, ini, fim, { description: desc });
      ev.setTag('enyto', '1');
      ev.removeAllReminders(); ev.addPopupReminder(0);
      api_(url, chave, 'PATCH', `/rest/v1/presencas?id=eq.${p.id}`, { evento_id: ev.getId() });
    } else {
      if (ev.getTitle() !== titulo) ev.setTitle(titulo);
      if (ev.getDescription() !== desc) ev.setDescription(desc);
    }
    if (ev.getColor() !== cor) ev.setColor(cor);
    vivos.add(ev.getId());
  });

  // presenças apagadas (cliente tocou em "Sair da fila"): remove eventos órfãos de hoje em diante
  const ini = new Date(`${hoje}T00:00:00-03:00`), fim = new Date(ini.getTime() + 62 * 864e5);
  agenda.getEvents(ini, fim).forEach(ev => {
    if (ev.getTag('enyto') === '1' && !vivos.has(ev.getId())) ev.deleteEvent();
  });
}

/* Rode esta função UMA vez para ligar a sincronização automática (a cada 1 minuto). */
function instalar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(1).create();
  sincronizar();
}

function api_(url, chave, metodo, caminho, corpo) {
  const r = UrlFetchApp.fetch(url.replace(/\/$/, '') + caminho, {
    method: metodo,
    contentType: 'application/json',
    headers: { apikey: chave, Authorization: 'Bearer ' + chave, Prefer: 'return=minimal' },
    payload: corpo ? JSON.stringify(corpo) : undefined,
    muteHttpExceptions: true
  });
  if (r.getResponseCode() >= 300) throw new Error(`Supabase ${r.getResponseCode()}: ${r.getContentText()}`);
  const t = r.getContentText();
  return t ? JSON.parse(t) : null;
}
