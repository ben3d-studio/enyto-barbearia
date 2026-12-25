/* ===== CONFIGURAÇÃO DO SITE ENYTO =====
   Preencha e salve. Deixe supabaseUrl vazio para ver em modo demonstração. */
window.ENYTO = {
  whatsapp: '5581992278676',        // só números, com 55 + DDD. Ex.: '5511912345678'
  instagram: 'barbeariadoenyto',
  instagramEnio: 'e.n.y.t.o',  // Instagram pessoal do Ênio       // ex.: 'enytobarbearia'
  pagamentoCorte: 'https://invoice.infinitepay.io/plans/enyto/dixu187pEx',  // link de pagamento da InfinitePay do Plano Corte (R$ 120)
  pagamentoCombo: 'https://invoice.infinitepay.io/plans/enyto/M43GJfuHUN',  // link de pagamento da InfinitePay do Plano Combo (R$ 150)
  pagamentoAvulsoCorte: 'https://link.infinitepay.io/enyto/VC1DLTAtUg-5zdqsEDiqr-40,00',  // link de pagamento da InfinitePay do corte avulso (R$ 40)
  pagamentoAvulsoCombo: 'https://link.infinitepay.io/enyto/VC1DLTAtUg-BcVtqsGKBG-50,00',  // link de pagamento da InfinitePay do combo avulso (R$ 50)
  pagamentoAvulsoBarba: '',  // link de pagamento da InfinitePay só da barba (R$ 25). Vazio = paga na barbearia

  // Pix dos serviços: com a chave aqui, o cliente paga o avulso com QR Code ou copia e cola. Para trocar de conta, mude só esta chave. A da caixinha é a de baixo.
  // A chave fica visível para quem abre o site. Celular: '+5581912345678'. CPF ou CNPJ: só os números. E-mail e chave aleatória: igual ao banco.
  pix: {
    chave: 'barbeariadoenyto@gmail.com',   // chave Pix da conta InfinitePay, enviada pelo Bên em 25/12/2026
    nome: 'Enyto Barbearia'   // nome que vai no código (o banco mostra o nome do dono da chave)
  },

  // Caixinha de Natal: opcional, aparece no agradecimento, depois que você marca o atendimento como feito no painel. Sem Pix e sem link, ela não aparece.
  caixinha: {
    ate: '2026-12-31',   // último dia em que aparece
    pix: '+5581992278676',   // chave Pix da caixinha, separada da dos serviços. Vazio = usa a chave de cima
    links: { 5: '', 10: '', 20: '', outro: '' }   // se preferir InfinitePay na caixinha: um link para cada valor
  },

  supabaseUrl: 'https://cqsedetlogykuofwbsgp.supabase.co',     // Supabase > Project Settings > API > Project URL
  supabaseKey: 'sb_publishable_O-FaUbCIQVfYSOKshKb4Bw_39mKEVvU',     // Supabase > Project Settings > API > anon public key

  // Para o Google: use EXATAMENTE o mesmo endereço do Perfil da Empresa no Google
  endereco: {
    rua: 'Rua da União',           // ex.: 'Rua Exemplo, 123'
    bairro: "Caixa D'Água",        // ex.: 'Centro'
    cidade: 'Olinda',        // ex.: 'São Paulo'
    uf: 'PE',            // ex.: 'SP'
    cep: ''            // ex.: '01000-000'
  },
  mapa: '',            // link do Perfil no Google Maps (botão Compartilhar), ex.: 'https://maps.app.goo.gl/...'
  fecha: ''            // horário que fecha, seg a sex, ex.: '23:00' (abre às 20:00)
};
