/* Pix com QR Code e copia e cola, no padrão do Banco Central. Usado no Pagamento e na caixinha.
   A chave fica em js/config.js (pix.chave). Vazia ou fora do formato, nada de Pix aparece. */
(function () {
  const E = window.EnytoApp, C = E.cfg.pix || {}, P = E.pix = {};
  const FORMATOS = [/^\+55\d{10,11}$/, /^\d{11}$/, /^[A-Z0-9]{12}\d{2}$/, /^[^\s@]+@[^\s@]+\.[^\s@]+$/, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i];
  P.valida = k => { k = String(k || '').trim(); return FORMATOS.some(f => f.test(k)) ? k : ''; };
  P.chave = P.valida(C.chave);
  P.reais = v => 'R$ ' + v.toFixed(2).replace('.', ',').replace(',00', '');

  const campo = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const limpo = (t, n) => t.normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, n).trim();
  const crc = s => { let c = 0xFFFF; for (const l of s) { c ^= l.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000 ? c << 1 ^ 0x1021 : c << 1) & 0xFFFF; } return c.toString(16).toUpperCase().padStart(4, '0'); };
  /* marca = o que aparece no extrato, só letras e números */
  P.codigo = (chave, valor, marca) => {
    const s = campo('00', '01') + campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', chave)) + campo('52', '0000') + campo('53', '986')
      + campo('54', valor.toFixed(2)) + campo('58', 'BR') + campo('59', limpo(C.nome || 'Enyto Barbearia', 25)) + campo('60', limpo((E.cfg.endereco || {}).cidade || 'Olinda', 15))
      + campo('62', campo('05', marca)) + '6304';
    return s + crc(s);
  };

  P.bloco = (chave, valor, marca) => {
    const cod = E.esc(P.codigo(chave, valor, marca));
    return `<div class="pix"><p>No app do seu banco, escolha <strong>Pix Copia e Cola</strong> e cole o código. Em outro celular, dá para ler o QR Code.</p>
      <label>Código Pix de ${P.reais(valor)}<input readonly value="${cod}"></label>
      <button class="btn" type="button" data-pixcopia>Copiar código Pix</button><p class="msg" role="status"></p>
      <div class="qr" data-qr="${cod}" role="img" aria-label="QR Code do Pix de ${P.reais(valor)}"></div></div>`;
  };
  /* o desenho do QR só é baixado quando alguém abre um Pix */
  let gerador = null;
  const baixar = () => gerador = gerador || new Promise((ok, erro) => { const s = document.createElement('script'); s.src = 'js/qrcode.js'; s.onload = ok; s.onerror = () => { gerador = null; erro(); }; document.head.append(s); });
  P.desenhar = async raiz => {
    const l = [...raiz.querySelectorAll('.qr:empty')]; if (!l.length) return;
    try { await baixar(); } catch (e) { return l.forEach(d => d.remove()); }   // o copia e cola continua valendo
    l.forEach(d => {
      const q = window.qrcode(0, 'M'); q.addData(d.dataset.qr); q.make();
      const n = q.getModuleCount(); let p = '';
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) p += `M${x + 4} ${y + 4}h1v1h-1z`;
      d.innerHTML = `<svg viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="#000" d="${p}"/></svg>`;
    });
  };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-pixcopia]'); if (!b) return;
    const bl = b.closest('.pix'), i = bl.querySelector('input'); let ok = true;
    try { await navigator.clipboard.writeText(i.value); } catch (err) { i.select(); ok = document.execCommand('copy'); }
    bl.querySelector('.msg').textContent = ok ? 'Código copiado. Agora é só colar no app do banco.' : 'Não consegui copiar. Segure o dedo no código e escolha Copiar.';
    if (ok) bl.dispatchEvent(new CustomEvent('pixcopiado', { bubbles: true }));
  });
})();
