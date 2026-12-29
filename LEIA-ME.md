# Site Enyto Barbearia: como colocar no ar

## O que tem nesta pasta

| Arquivo | Para que serve |
|---|---|
| `index.html` | O site: serviços, preços, Enyto Club, lista da noite e contato |
| `cliente.html` | Área do cliente: cadastro, escolha do serviço, **Entrar na fila**, posição e espera ao vivo, contador do plano (ex.: 2/4) e histórico |
| `admin.html` | Painel do barbeiro: fila de hoje (chamar, finalizar, não apareceu, subir, tirar, fechar), clientes, dar baixa no plano, avulso e ativar plano |
| `js/config.js` | **O único arquivo que você precisa editar**: WhatsApp, Instagram e as chaves do Supabase |
| `supabase/banco.sql` | Cria o banco de dados (rodar uma vez) |
| `supabase/fila.sql` | Acrescenta a fila online ao banco (rodar depois do `banco.sql`) |
| `supabase/clientes.sql` | Preço combinado, data de nascimento e pagamentos (rodar depois do `fila.sql`) |
| `supabase/gestao.sql` | Estoque, procedimentos químicos, finanças e fotos dos produtos, só para o barbeiro (rodar depois do `ficha.sql`) |
| `supabase/ranking.sql` | Clientes do ano (quem mais gastou e mais veio) e clientes sumidos, com quem já foi chamado (rodar depois do `gestao.sql`) |
| `js/gestao.js` e `css/gestao.css` | As abas **Estoque** e **Finanças** do painel |
| `supabase/fidelidade.sql` | Acrescenta o cartão fidelidade ao banco (rodar por último, depois do `clientes.sql`) |
| `supabase/fidelidade-carimbos.sql` | Cartão fidelidade por carimbos: paga 5, ganha 1 corte |
| `supabase/acompanhante.sql` | Mais 1 pessoa na fila, com quem a levou (roda depois do horarios.sql e do gestao.sql) |
| `supabase/pago.sql` | O cliente diz se pagou no site ou pessoalmente (roda depois do ficha.sql) |
| `supabase/assinatura.sql` | Vencimento, atraso e aceite do regulamento do Enyto Club (rodar depois do `fidelidade.sql`) |
| `supabase/termos.sql` | Aceite dos termos por quem não é assinante (rodar depois do `assinatura.sql`) |
| `supabase/datas.sql` | O cliente escolhe a noite, e o barbeiro fecha datas |
| `supabase/avisos.sql` | Mensagem opcional nas noites fechadas (rodar depois do `datas.sql`) |
| `supabase/barba.sql` | Serviço só barba, R$ 25 (rodar depois do `ficha.sql` e antes do `vouchers.sql`; repetir se rodar um dos anteriores) |
| `supabase/preferencia.sql` | Assinante só passa na frente quando o barbeiro confirma, e opção de mostrar a senha (rodar depois do `datas.sql`; repetir se rodar o `fila.sql`) |
| `supabase/ficha.sql` | Ficha do cliente: valor das visitas, desativar e excluir cadastro |
| `supabase/vouchers.sql` | Vouchers que o assinante dá a um amigo (rodar depois do `ficha.sql`) |
| `supabase/indicacao.sql` | Indicação por link com prêmio (rodar por último; repetir se rodar o `fidelidade-carimbos.sql`) |
| `supabase/senha.sql` | Senha provisória para o cliente que esqueceu (rodar por último) |
| `supabase/notificacoes.sql` | Avisos da fila no celular (rodar por último, depois do `datas.sql`) |
| `sw.js`, `js/avisos.js` | Recebem e ligam os avisos da fila no celular. O `servidor.js` é quem envia |
| `app.webmanifest`, `painel.webmanifest` | Nome, ícone e tela inicial do app instalado: um para os clientes, outro para o painel |
| `js/instalar.js` | Botão **Instalar no celular** e atualização do app quando ele volta a ser aberto |
| `regulamento.html` | Regulamento do Enyto Club. Se mudar o texto, mude também `VERSAO` em `js/assinatura.js` |
| `google-agenda/Codigo.gs` | Manda a lista da noite para o Google Agenda da barbearia |

Enquanto o `config.js` estiver sem as chaves do Supabase, a área do cliente e o painel abrem em **modo demonstração**, com clientes de exemplo.

---

## 1. Banco de dados (Supabase, plano gratuito)

1. Crie uma conta em supabase.com com o e-mail da barbearia e clique em **New project**. Escolha a região **South America (São Paulo)** e guarde a senha do banco.
2. Abra **SQL Editor**, cole todo o conteúdo de `supabase/banco.sql` e clique em **Run**. Depois faça o mesmo, nesta ordem, com `supabase/fila.sql`, `supabase/clientes.sql`, `supabase/fidelidade.sql`, `supabase/assinatura.sql`, `supabase/datas.sql`, `supabase/avisos.sql`, `supabase/ficha.sql`, `supabase/senha.sql`, `supabase/barba.sql`, `supabase/preferencia.sql`, `supabase/notificacoes.sql`, `supabase/vouchers.sql`, `supabase/gestao.sql`, `supabase/marcar.sql`, `supabase/horarios.sql`, `supabase/termos.sql`, `supabase/fidelidade-carimbos.sql`, `supabase/acompanhante.sql`, `supabase/pago.sql`, `supabase/ranking.sql` e `supabase/indicacao.sql`.
3. Vá em **Project Settings → API** e copie:
   - **Project URL** → cole em `supabaseUrl` no `js/config.js`
   - **anon public** → cole em `supabaseKey` no `js/config.js`
4. Vá em **Authentication → URL Configuration** e coloque o endereço do site em **Site URL** (`https://barbeariadoenyto.com.br`).
5. Preencha também `whatsapp` (55 + DDD + número, só números) e `instagram` no `config.js`.

## 2. Dar acesso de administrador ao Ênio

1. Com o site no ar, o Ênio abre `cliente.html`, toca em **Criar cadastro** e confirma o e-mail.
2. No Supabase, em **SQL Editor**, rode a última linha do `banco.sql`, trocando o e-mail pelo dele:
   ```sql
   update public.clientes set admin = true where id = (select id from auth.users where email = 'EMAIL-DO-ENIO');
   ```
3. Pronto: o painel fica em `barbeariadoenyto.com.br/admin.html`. Dica: no celular, toque em **Instalar no celular**, dentro do painel.

## 3. Colocar o site no ar (GitHub + Cloudflare Pages + Registro.br)

**GitHub**
1. Em github.com, clique em **New repository**, use o nome `enyto-barbearia`, deixe **Private** e crie.
2. Na página do repositório, clique em **uploading an existing file**, arraste **todo o conteúdo** desta pasta (não a pasta em si) e clique em **Commit changes**.

**Cloudflare Pages**
3. Em dash.cloudflare.com, vá em **Workers & Pages → Create → Pages → Connect to Git** e escolha o repositório `enyto-barbearia`.
4. Em **Framework preset**, escolha **None**. Deixe **Build command** vazio e **Build output directory** como `/`. Clique em **Save and Deploy**. O site já abre em `enyto-barbearia.pages.dev`.

**Domínio do Registro.br**
5. No Cloudflare, clique em **Add a domain**, digite `barbeariadoenyto.com.br` e escolha o plano **Free**. O Cloudflare vai mostrar 2 nameservers (ex.: `ana.ns.cloudflare.com`).
6. No Registro.br, abra o domínio, vá em **DNS → Alterar servidores DNS** e troque pelos 2 nameservers do Cloudflare. A troca leva de algumas horas a 1 dia.
7. Quando o domínio aparecer como **Active** no Cloudflare, volte ao projeto do Pages, abra **Custom domains → Set up a custom domain** e adicione `barbeariadoenyto.com.br` e `www.barbeariadoenyto.com.br`. O HTTPS é ativado sozinho.

Para atualizar o site depois, troque os arquivos no GitHub: o Cloudflare publica a nova versão sozinho em cerca de 1 minuto.

## 4. Lista da noite no Google Agenda

Cada cliente que entrar na fila vira um evento das **20h às 21h** na agenda do e-mail da barbearia:
verde = na fila, amarelo = marcou a noite e ainda não confirmou, cinza = atendido. Se o cliente desistir, faltar ou você tirar da fila, o evento some.
O link do painel (`admin.html`) aparece dentro de cada evento.

1. Entre no Google com o **e-mail da barbearia** e abra script.google.com → **Novo projeto**.
2. Apague o que estiver no editor e cole todo o conteúdo de `google-agenda/Codigo.gs`.
3. Clique na engrenagem (**Configurações do projeto**) e, em **Propriedades do script**, adicione:
   - `SUPABASE_URL` = o mesmo Project URL do passo 1
   - `SUPABASE_SERVICE_KEY` = no Supabase, **Project Settings → API → service_role** (essa chave é secreta: não coloque no site nem mande para ninguém)
4. Volte ao editor, escolha a função **instalar** no menu de cima e clique em **Executar**. Autorize o acesso à agenda quando o Google pedir.
5. A partir daí a agenda é atualizada a cada 1 minuto, também no celular.

## Como funciona no dia a dia

- **Cliente com cadastro:** de segunda a sexta, entra em `cliente.html`, escolhe o serviço e toca em **Entrar na fila**. Recebe um bilhete com o lugar na fila (1º, 2º), que se ajusta sozinho, e vê quantos estão na frente e a espera, tudo ao vivo. A tela fica verde quando chega a vez.
- **Outra noite:** o cliente escolhe a data (segunda a sexta, até 15 dias antes) e já garante o lugar. Marca uma noite por vez, além da fila do dia. No dia, ele confirma que vem até a hora que você escolher em **Próximas noites** (**Confirmar até as**, começa em 18h); sem confirmar, o lugar é liberado e ele não é chamado. Em **Próximas noites**, no painel, você vê quem está em cada data, marca **Lotou** ou **Não vou atender** e muda a antecedência ou desliga a confirmação. Em **Fechar datas**, marque várias de uma vez e, se quiser, ponha uma mensagem, escrita por você ou uma das frases prontas (feriado, descanso, férias, motivos pessoais, motivos de saúde): ela aparece para o cliente e, nos 7 dias antes, no topo do site. Dá para mudar depois em **Editar mensagem**.
- **Abrir antes das 20h:** toque em **Barbearia aberta**. As previsões de todos passam a contar daquela hora, você já pode chamar, e quem ligou os avisos recebe que abriu mais cedo. Quem só puder vir às 20h não perde o lugar: se você chamar e a pessoa não estiver, use **Ainda não chegou: voltar para a fila**.
- **Fechar no fim da noite:** **Vai fechar** mostra ao cliente quanto tempo ainda tem para entrar na fila (15, 30, 45 ou 60 minutos). Depois disso ninguém novo entra; quem já está continua. **Fechar a fila** fecha na hora.
- **Mais 1 pessoa:** quem leva o filho, por exemplo, marca **Levar mais 1 pessoa** ao entrar na fila e escreve o nome e o serviço. Cada um tem o próprio lugar, um logo depois do outro, e os dois contam na espera. O acompanhante é sempre avulso: não gasta o plano do assinante, e a visita fica no histórico de quem o levou, com o nome dele. Você também inclui pelo painel, na seta ao lado do nome, em **+1 pessoa**. Para cobrar um preço só pelos dois, como os gêmeos, use **Preço combinado** no lugar disso.
- **Pôr o cliente em outra noite:** na linha do cliente, toque em **Pôr na fila de outro dia**, escolha o dia e o serviço (ou o preço combinado). Ele vê o lugar na área dele, e **Avisar no WhatsApp** abre a conversa com a mensagem pronta. Quem você põe já entra confirmado e não precisa abrir o site no dia; se desistir, toque em **Tirar**.
- **Cliente sem cadastro:** manda pelo WhatsApp ou chega na hora. No painel, escreva o nome em **Chegou sem cadastro** e toque em **Colocar na fila**.
- **Você:** toque em **Chamar agora** para começar e, ao terminar cada corte, em **Finalizar**. A cadeira fica livre, para dar tempo de limpar o local, e o próximo só é chamado (e avisado no celular) quando você tocar em **Chamar agora**. Se você chamou alguém que ainda não chegou, toque em **Ainda não chegou: voltar para a fila**: a pessoa fica logo depois do próximo. Com a cadeira livre, dá para chamar qualquer pessoa pela seta ao lado do nome. Se o cliente tem plano que cobre o serviço, já desconta dos 4 do mês, sem perguntar. Se o plano não cobre (outro serviço, 4 usos feitos, uso repetido no dia ou atraso), o painel pergunta: **Pagou à parte**, que entra nas Finanças, ou **Finalizar sem cobrar**. Quem não é assinante é registrado como avulso. **Não apareceu** pula a pessoa, a seta ao lado de cada nome abre **Subir**, **Descer** e **Tirar da fila**, e **Fechar a fila** para de receber gente só naquele dia.
- **Pagamentos:** o cliente paga dentro da área dele. Quem toca em pagar aparece no painel em **Pagamentos para conferir**. Confira no app do banco (Pix) ou na InfinitePay e toque em **Recebi** (dá para usar uma data anterior). Se for plano, ele já fica ativo. Assinante com o plano em dia não vê os botões de avulso.
- **Pix:** preencha `pix.chave` no `js/config.js` e o avulso passa a ter QR Code e copia e cola no valor do serviço, inclusive no preço combinado. A InfinitePay continua como segunda opção, e os planos seguem só nela. O site não fica sabendo quando o Pix cai: o cliente toca em **Já paguei** e você confere no banco. Sem chave, nada de Pix aparece.
- **Agradecimento:** quando você marca o atendimento como feito, o cliente vê um obrigado com o que ganhou no cartão fidelidade ou quanto já usou do plano. Fica 3 dias ou até ele fechar. Em **Finalizar sem cobrar**, ele vê só que o atendimento foi feito.
- **Como pagou:** no mesmo agradecimento, quem fez serviço avulso escolhe **Pagar no site** ou **Paguei pessoalmente**. O aviso aparece em **Pagamentos para conferir**: toque em **Recebi** ou **Não recebi** (aí ele vê que falta acertar). O valor não entra de novo em Finanças, que já conta a visita quando você finaliza, mesmo se ele ainda não pagou. Precisa do `supabase/pago.sql`.
- **Caixinha de Natal:** aparece nesse agradecimento, depois que você marca o atendimento como feito no painel (e por 3 dias, para quem não estava com a página aberta). Some sozinha depois de 31/12. É opcional e vai em Pix ou link separado, fora do valor do corte e do caixa do painel. Quem copia o código ou toca em **Agora não** não vê de novo naquele aparelho. Usa a chave de `caixinha.pix` no `js/config.js`, separada da chave dos serviços (`pix.chave`); também aceita links. Sem nada disso, ela não aparece.
- **Lista de clientes:** uma linha por cliente. Toque nela para abrir os dados e as opções.
- **Ficha do cliente:** abra a linha do cliente e toque em **Ver ficha**. Mostra quanto ele deixou, visitas, intervalo, cartão fidelidade e histórico, e deixa corrigir nome, WhatsApp e nascimento. Cadastro falso sem visita nem pagamento pode ser **excluído**; quem já tem histórico só pode ser **desativado** (e reativado depois, em **Desativados**). O valor soma avulsos e mensalidades marcadas em **Recebi**. Precisa do `supabase/ficha.sql`, que roda por último.
- **Vouchers:** no painel, abra a aba **Vouchers**. **Criar os que faltam** faz um código para cada assinante em dia. Em **Criar um voucher com código e desconto seus**, você escolhe o código e o desconto, em % ou em R$, e vê na hora quanto o cliente paga. Mande pelo WhatsApp: o convidado abre o link, faz o cadastro e o desconto entra sozinho na fila. Ele paga na barbearia. O código vale uma vez, e o de assinante é só para quem ainda não tem visita registrada. A visita também vale 1 carimbo no cartão fidelidade, se estiver ligado e não for só barba. Desfazer a visita devolve o voucher.
- **Indicação por link:** cada cliente tem um link próprio na área dele (**Indique e ganhe**). O amigo abre, faz o cadastro e, no primeiro corte ou combo pago, quem indicou ganha sozinho: o avulso, 1 carimbo extra (no máximo 1 por cartão; os outros esperam o próximo); o assinante, 1 corte grátis a cada 3 amigos. Só barba, voucher e acompanhante não contam. No painel, veja quem trouxe quem e mude as regras no fim da aba **Vouchers**. Para o assinante usar o corte, toque em **Usar corte grátis por indicação** na linha dele. Desfazer a visita desfaz o prêmio.
- **Login do cliente:** entra uma vez e continua logado naquele celular, até tocar em **Sair**. O `servidor.js` guarda uma cópia do login num cookie do site, porque o iPhone apaga o que a página salva depois de 7 dias sem visita. O navegador de dentro do Instagram guarda um login separado.
- **Instalar no celular:** o site e o painel têm um botão que põe o ícone junto dos outros apps. No Android instala na hora; no iPhone, a Apple não deixa instalar por botão, então ele mostra o caminho com desenhos e uma seta para o lugar certo do Safari. Se a Apple mudar o Safari de novo, os passos ficam na função `guia` do `js/instalar.js`. São dois apps: **Enyto** (fundo escuro), para os clientes, e **Painel Enyto** (fundo verde), para você. No iPhone, pode pedir para entrar uma vez, porque o app guarda o login separado do Safari. O app usa sempre a versão atual do site: publicou, mudou.
- **Avisos no celular:** o cliente toca em **Ligar avisos** na área dele e recebe, mesmo com o site fechado, quantas pessoas faltam, quando é o próximo e quando chega a vez. O aviso nunca mostra o nome de outro cliente. No iPhone, só funciona com o site instalado na tela inicial (iOS 16.4 ou mais novo). Para começar: rode `supabase/notificacoes.sql`, publique o site, abra o painel e toque em **Ligar avisos**, em **Avisos no celular do cliente**. O botão cria a chave dos avisos sozinho e serve também para desligar. É de graça, e o celular sem internet recebe só o último aviso.
- **Cliente esqueceu a senha:** na ficha dele, toque em **Criar senha provisória** e em **Enviar no WhatsApp**. Ao entrar com ela, o site pede para ele criar a própria. Para o cliente resolver sozinho por e-mail, é preciso ligar um envio próprio no Supabase (Authentication → SMTP), porque o envio padrão só atende e-mails da equipe do projeto.
- **Preço combinado:** no cartão do cliente, toque em **Preço combinado** e preencha o que é, quantas pessoas, valor total e tempo total. Ex.: a mãe entra na fila uma vez para os dois filhos e já vê o valor acertado.
- **Senha (001, 002…):** continua sendo gerada, mas nasce escondida. Para mostrar no bilhete e na fila, marque **Mostrar a senha** no painel, abaixo de **Tempo de cada serviço**. Pode ligar e desligar quando quiser.
- **Preferência:** todos entram no fim da fila, por ordem de chegada. Para adiantar um assinante com o plano em dia, abra a linha dele e toque em **Dar preferência**: ele passa quem está esperando, menos quem você já adiantou. **Subir** e **Descer** continuam valendo para qualquer um.
- **Termos da barbearia:** quem não é assinante aceita uma vez, ao entrar na fila. Quem já está na lista vê o pedido abaixo dela. O texto fica em `js/assinatura.js` (`A.termoAvulso`); se mudar, troque a data em `A.TERMOS` e todos aceitam de novo. O painel mostra quem ainda não aceitou.
- **Cartão fidelidade:** paga 5, ganha 1 corte. No painel, abra **Cartão fidelidade** para ligar, desligar ou mudar as regras. Cada corte ou combo avulso que você registra carimba sozinho; preço combinado para 2 pessoas ganha 2 carimbos. Só barba e assinante não ganham carimbo. **Pôr 1 carimbo** e **Tirar 1 carimbo**, na linha do cliente, mudam o cartão à mão. Com o cartão completo, use o prêmio na linha do cliente ou ao finalizar na fila. **Desfazer último** tira o carimbo da visita ou devolve os carimbos do prêmio. O cliente vê o cartão no alto da área dele (logo abaixo do lugar na fila, quando está na fila) e quantos dias faltam para o carimbo mais antigo ou o prêmio vencer, com destaque nos últimos 15 dias. Se rodar o `fidelidade.sql` de novo, rode o `fidelidade-carimbos.sql` por último.
- **Só barba (R$ 25):** é sempre avulsa, mesmo para assinante, e não gasta uso do plano. Não ganha carimbo no cartão fidelidade. Para cobrar pelo site, crie o link na InfinitePay e cole em `pagamentoAvulsoBarba` no `js/config.js`; vazio, paga na barbearia.
- **Tempo de cada serviço:** ajuste no painel. A espera que o cliente vê sai daí. A noite vai até as 4h, então a fila não some à meia-noite.
- **Assinatura:** o cliente paga pela InfinitePay. Depois do pagamento, no painel, toque em **Ativar plano**, escolha o plano e a data de adesão. O ciclo renova no mesmo dia de cada mês. No dia do vencimento, o cliente aparece em **Pagamentos para conferir**: confira na InfinitePay e toque em **Recebi**. **Sem essa marcação, ele vê um aviso e, depois de 5 dias, perde a coroa e o uso do plano até você marcar.** Quem já era assinante só entra nesse controle quando você abre **Plano**, confere o vencimento e salva. Para pausar, desmarque **Assinatura ativa**.

## Site claro e escuro

O botão de sol ou lua, no topo de todas as páginas, troca entre o site claro e o escuro. Enquanto a pessoa não toca nele, o site segue o aparelho dela. As cores ficam só em `css/tema.css`: para mudar um tom, troque ali. Em telas novas, use essas variáveis (`var(--g)`, `var(--ink)`) no lugar de cores fixas.
