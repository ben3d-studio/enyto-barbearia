/* Tema claro ou escuro. Segue o aparelho até a pessoa tocar no botão; depois vale a escolha dela, guardada no navegador.
   Carregado no <head>, antes do corpo, para a página não piscar na cor errada. */
(() => {
  const raiz = document.documentElement, claroNoAparelho = matchMedia('(prefers-color-scheme: light)');
  const lida = () => { try { return localStorage.getItem('tema'); } catch (e) { return null; } };
  let escolha = lida(), botao;
  const SOL = '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>';
  const LUA = '<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/>';
  const atual = () => escolha === 'claro' || escolha === 'escuro' ? escolha : claroNoAparelho.matches ? 'claro' : 'escuro';
  function aplicar() {
    const t = atual(); raiz.dataset.tema = t;
    if (!botao) return;
    const nome = t === 'claro' ? 'Usar o site escuro' : 'Usar o site claro';
    botao.setAttribute('aria-label', nome); botao.title = nome;
    botao.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t === 'claro' ? LUA : SOL}</svg>`;
  }
  aplicar();
  claroNoAparelho.addEventListener('change', aplicar);
  addEventListener('storage', e => { if (e.key === 'tema') { escolha = e.newValue; aplicar(); } });
  addEventListener('DOMContentLoaded', () => {
    const nav = document.querySelector('nav .wrap') || document.querySelector('nav'); if (!nav) return;
    botao = document.createElement('button'); botao.type = 'button'; botao.className = 'tema';
    botao.onclick = () => { escolha = atual() === 'claro' ? 'escuro' : 'claro'; try { localStorage.setItem('tema', escolha); } catch (e) {} aplicar(); };
    nav.append(botao); aplicar();
  });
})();
