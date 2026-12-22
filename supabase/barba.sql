-- ===== Serviço só barba (R$ 25) =====
-- Rode no Supabase > SQL Editor DEPOIS do ficha.sql e ANTES do vouchers.sql e do gestao.sql. Pode rodar mais de uma vez.
-- Se rodar de novo o fila.sql, o clientes.sql, o fidelidade.sql, o datas.sql ou o ficha.sql, rode este outra vez.
-- Os planos não cobrem barba sozinha: a visita é sempre avulsa.

do $$ begin
  if to_regprocedure('public.valor_do_uso(text, text)') is null or to_regprocedure('public.reservar_noite(date, text)') is null or to_regclass('public.fidelidade_config') is null then
    raise exception 'Rode primeiro o fidelidade.sql, o datas.sql e o ficha.sql, e depois este arquivo.';
  end if;
end $$;

alter table public.presencas drop constraint if exists presencas_servico_check;
alter table public.presencas add constraint presencas_servico_check check (servico in ('corte','combo','barba'));
alter table public.combinados drop constraint if exists combinados_servico_check;
alter table public.combinados add constraint combinados_servico_check check (servico in ('corte','combo','barba'));
alter table public.pagamentos drop constraint if exists pagamentos_tipo_check;
alter table public.pagamentos add constraint pagamentos_tipo_check check (tipo in ('corte','combo','barba','plano_corte','plano_combo'));

-- tempo na cadeira, mudado no painel como os outros
alter table public.fila_config add column if not exists min_barba int not null default 30 check (min_barba between 5 and 180);
grant update (min_barba) on public.fila_config to authenticated;
-- só barba ganha carimbo? Desligado até o barbeiro marcar no painel
alter table public.fidelidade_config add column if not exists barba_carimba boolean not null default false;
grant update (barba_carimba) on public.fidelidade_config to authenticated;

-- as funções abaixo são as mesmas de antes, agora com a barba
create or replace function public.entrar_na_fila(p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila();
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_servico is null or p_servico not in ('corte','combo','barba') then raise exception 'Escolha o serviço'; end if;
  if extract(isodow from hoje) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  if exists (select 1 from fila_config where fechada_dia = hoje) or exists (select 1 from noites where dia = hoje) then
    raise exception 'A fila de hoje está fechada'; end if;
  insert into presencas (cliente_id, dia, servico, aceito, criado_em)
  values (auth.uid(), hoje, p_servico, true, clock_timestamp())
  on conflict (cliente_id, dia) do update
    set status = 'confirmado', aceito = true, servico = excluded.servico, chamado_em = null, criado_em = excluded.criado_em
    where presencas.status = 'faltou';
end $$;

create or replace function public.reservar_noite(p_dia date, p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila(); k combinados; c fila_config;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_servico is null or p_servico not in ('corte','combo','barba','combinado') then raise exception 'Escolha o serviço'; end if;
  select * into c from fila_config where id = 1 for update;   -- toque duplo não reserva duas noites
  if p_dia is null or p_dia <= hoje then raise exception 'Escolha uma data depois de hoje'; end if;
  if p_dia > hoje + c.antecedencia then raise exception 'Essa data ainda não abriu. Dá para entrar com até % dias de antecedência', c.antecedencia; end if;
  if extract(isodow from p_dia) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  if exists (select 1 from noites where dia = p_dia) then raise exception 'Essa noite está fechada. Escolha outra data'; end if;
  if exists (select 1 from presencas where cliente_id = auth.uid() and dia = p_dia) then raise exception 'Essa data não está disponível para você. Fale com o barbeiro'; end if;
  if exists (select 1 from presencas p where p.cliente_id = auth.uid() and p.dia > hoje and p.status = 'confirmado'
             and not exists (select 1 from noites n where n.dia = p.dia and n.situacao = 'folga')) then
    raise exception 'Você já está na lista de outra noite. Para trocar, saia dela primeiro'; end if;
  if p_servico = 'combinado' then
    select * into k from combinados where cliente_id = auth.uid();
    if not found then raise exception 'Este combinado não existe mais. Atualize a página.'; end if;
  end if;
  insert into presencas (cliente_id, dia, servico, aceito, criado_em, descricao, pessoas, valor, minutos)
  values (auth.uid(), p_dia, coalesce(k.servico, p_servico), false, clock_timestamp(), k.descricao, coalesce(k.pessoas, 1), k.valor, k.minutos);
end $$;

create or replace function public.valor_do_uso(p_tipo text, p_servico text) returns numeric
language sql immutable set search_path = public as $$
  select case
    when p_tipo <> 'avulso' then 0
    when p_servico ~ '\(R\$ [\d.]+(,\d{1,2})?\)$'   -- preço combinado: "Corte dos gêmeos (R$ 60)"
      then replace(replace(substring(p_servico from '\(R\$ ([\d.]+(?:,\d{1,2})?)\)$'), '.', ''), ',', '.')::numeric
    when p_servico = 'Corte' then 40
    when p_servico = 'Corte + barba' then 50
    when p_servico = 'Barba' then 25
  end
$$;

create or replace function public.iniciar_pagamento(p_tipo text) returns void
language plpgsql security definer set search_path = public as $$
declare v numeric := case p_tipo when 'corte' then 40 when 'combo' then 50 when 'barba' then 25 when 'plano_corte' then 120 when 'plano_combo' then 150 end;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if v is null then raise exception 'Escolha o que vai pagar'; end if;
  insert into pagamentos (cliente_id, tipo, valor) values (auth.uid(), p_tipo, v)
  on conflict (cliente_id, tipo) where status = 'aberto' do update set criado_em = now(), valor = excluded.valor;
end $$;

create or replace function public.fidelidade_uso() returns trigger
language plpgsql security definer set search_path = public as $$
declare c fidelidade_config; gastos int;
begin
  if new.tipo = 'plano' then return null; end if;
  select * into c from fidelidade_config where id = 1;
  if new.tipo = 'avulso' then
    if c.ligado and not eh_club(new.cliente_id) and (c.barba_carimba or new.servico !~ '^Barba( com voucher|$)') then
      insert into carimbos (cliente_id, uso_id, dia)
      values (new.cliente_id, new.id, ((new.data at time zone 'America/Recife') - interval '4 hours')::date);
    end if;
    return null;
  end if;
  if not c.ligado then raise exception 'O cartão fidelidade está desligado'; end if;
  if not extract(isodow from dia_da_fila())::int = any (c.dias) then raise exception 'Hoje não é dia de usar o prêmio'; end if;
  perform 1 from clientes where id = new.cliente_id for update;   -- toque duplo não gasta duas vezes
  update carimbos set premio_id = new.id where id in (
    select id from carimbos where cliente_id = new.cliente_id and premio_id is null
      and dia >= dia_da_fila() - c.validade_dias order by dia, id limit c.meta);
  get diagnostics gastos = row_count;
  if gastos < c.meta then raise exception 'Cartão incompleto: % de % carimbos', gastos, c.meta; end if;
  return null;
end $$;

notify pgrst, 'reload schema';
