/* Caixinha de Natal: aparece no agradecimento ao cliente, depois que o barbeiro marca o atendimento como feito.
   É opcional, em Pix ou link separado, e não entra no valor do corte. Os dados ficam em js/config.js (caixinha). */
(function () {
  const E = window.EnytoApp, C = E.cfg.caixinha || {}, links = C.links || {};
  const X = E.caixinha = {}, FEITO = 'enyto-caixinha-' + (C.ate || '').slice(0, 4);
  const VALORES = [5, 10, 20], MIN = 1, MAX = 500;
  const ler = () => { try { return localStorage.getItem(FEITO); } catch (e) { return null; } };
  const guardar = () => { try { localStorage.setItem(FEITO, '1'); } catch (e) { /* só não lembra na próxima visita */ } };
  const brl = v => 'R$ ' + v.toFixed(2).replace('.', ',').replace(',00', '');

  X.ativa = () => !!C.ate && E.hojeISO() <= C.ate && !!(C.pix || Object.values(links).some(Boolean));

  /* atendimento marcado como feito nos últimos 3 dias: quem não estava com a tela aberta na hora também vê */
  X.visitou = usos => usos.some(u => { const d = Date.now() - new Date(u.data); return d >= 0 && d < 3 * 864e5; });

  /* Pix Copia e Cola no padrão do Banco Central, com o valor já preenchido */
  const campo = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const limpo = (t, n) => t.normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, n).trim();
  const crc = s => { let c = 0xFFFF; for (const l of s) { c ^= l.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000 ? c << 1 ^ 0x1021 : c << 1) & 0xFFFF; } return c.toString(16).toUpperCase().padStart(4, '0'); };
  X.codigo = valor => {
    const s = campo('00', '01') + campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', C.pix.trim())) + campo('52', '0000') + campo('53', '986')
      + campo('54', valor.toFixed(2)) + campo('58', 'BR') + campo('59', limpo(C.nome || 'Enyto Barbearia', 25)) + campo('60', limpo((E.cfg.endereco || {}).cidade || 'Olinda', 15))
      + campo('62', campo('05', 'CAIXINHA')) + '6304';
    return s + crc(s);
  };
  X.valor = t => { const s = String(t).replace(/[R$\s]/g, ''); if (!/^\d+([.,]\d{1,2})?$/.test(s)) return null; const v = +s.replace(',', '.'); return v >= MIN && v <= MAX ? v : null; };

  let box = null, aberta = false;
  const passo = h => { box.querySelector('.cxp').innerHTML = h; };

  /* mostra no topo, acima da fila; quem já respondeu não vê de novo */
  X.mostrar = antesDe => {
    if (aberta || !X.ativa() || ler()) return;
    aberta = true;
    const op = C.pix ? VALORES : VALORES.filter(v => links[v]);
    const bt = v => C.pix ? `<button class="btn ghost" type="button" data-cx="${v}">${brl(v)}</button>` : `<a class="btn ghost" data-cxlink target="_blank" rel="noopener" href="${E.esc(links[v])}">${v === 'outro' ? 'Outro valor' : brl(v)}</a>`;
    box = document.createElement('section');
    box.className = 'card anim cx'; box.setAttribute('aria-label', 'Caixinha');
    box.innerHTML = `<h3>Obrigado pela visita! 💚</h3>
      <p>Quer deixar uma <strong>caixinha de ${E.hojeISO() < C.ate.slice(0, 4) + '-12-26' ? 'Natal' : 'fim de ano'}</strong>? 🎄 <span class="mute">É opcional e separada do valor do corte.</span></p>
      <div class="cxv">${op.map(bt).join('')}${C.pix ? '<button class="btn ghost" type="button" data-cx="outro">Outro valor</button>' : links.outro ? bt('outro') : ''}</div>
      <div class="cxp" aria-live="polite"></div>
      <button class="cxn" type="button" data-cx="nao">Agora não</button>`;
    box.addEventListener('click', clicou);
    box.addEventListener('submit', e => {
      e.preventDefault();
      const v = X.valor(box.querySelector('#cxOutro').value);
      if (!v) { box.querySelector('#cxErro').textContent = `Digite um valor de ${brl(MIN)} a ${brl(MAX)}.`; return; }
      pix(v);
    });
    antesDe.before(box);
  };

  function pix(v) {
    passo(`<p>Copie o código e pague no aplicativo do seu banco, em <strong>Pix Copia e Cola</strong>.</p>
      <label>Código Pix de ${brl(v)}<input id="cxCod" readonly value="${E.esc(X.codigo(v))}"></label>
      <button class="btn" type="button" data-cx="copiar">Copiar código Pix</button><p class="msg" id="cxOk"></p>`);
  }
  async function clicou(e) {
    if (e.target.closest('[data-cxlink]')) { guardar(); passo('<p class="msg">O pagamento abriu em outra aba. Muito obrigado pelo carinho!</p>'); return; }
    const b = e.target.closest('[data-cx]'); if (!b) return;
    const q = b.dataset.cx;
    if (q === 'nao') { guardar(); box.remove(); return; }
    if (q === 'copiar') {
      const i = box.querySelector('#cxCod'); let ok = true;
      try { await navigator.clipboard.writeText(i.value); } catch (err) { i.select(); ok = document.execCommand('copy'); }
      box.querySelector('#cxOk').textContent = ok ? 'Código copiado. Agora é só colar no aplicativo do banco. Muito obrigado pelo carinho!' : 'Não consegui copiar. Segure o dedo no código e escolha Copiar.';
      if (ok) { guardar(); box.querySelector('.cxn').textContent = 'Fechar'; }
      return;
    }
    box.querySelectorAll('.cxv .btn').forEach(x => x.setAttribute('aria-pressed', x === b));
    if (q !== 'outro') return pix(+q);
    passo(`<form novalidate><label>Qual valor?<input id="cxOutro" inputmode="decimal" autocomplete="off" placeholder="Ex.: 15"></label><p class="msg err" id="cxErro"></p><button class="btn" type="submit">Continuar</button></form>`);
    box.querySelector('#cxOutro').focus();
  }
})();
