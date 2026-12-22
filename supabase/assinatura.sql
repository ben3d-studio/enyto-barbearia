-- ===== Enyto Club: vencimento, atraso e aceite do regulamento =====
-- Rode no Supabase > SQL Editor DEPOIS de fila.sql, clientes.sql e fidelidade.sql, e ANTES de publicar o site novo.
-- Só acrescenta e pode rodar mais de uma vez. Se rodar o fila.sql ou o clientes.sql de novo, rode este por último.

do $$ begin
  if to_regprocedure('public.conferir_pagamento(bigint, boolean, date)') is null then
    raise exception 'Rode primeiro o fila.sql e o clientes.sql, e depois este arquivo.';
  end if;
end $$;

-- dia do próximo vencimento. Vazio = o barbeiro ainda não controla o pagamento deste cliente, e nada é suspenso
alter table public.clientes add column if not exists pago_ate date;

-- primeiro vencimento depois de um dia, sempre no mesmo dia da adesão (31 vira o último dia do mês curto)
create or replace function public.proximo_vencimento(p_inicio date, p_apos date) returns date
language sql immutable set search_path = public as $$
  select min((p_inicio + make_interval(months => n))::date)
  from generate_series(1, greatest(1, (extract(year from p_apos) - extract(year from p_inicio))::int * 12
    + (extract(month from p_apos) - extract(month from p_inicio))::int + 1)) n
  where (p_inicio + make_interval(months => n))::date > p_apos
$$;

-- assinante com direito à coroa, à preferência e ao plano: em dia ou nos 5 dias de tolerância
create or replace function public.eh_club(p_cliente uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select ativo and plano is not null and inicio is not null
    and (pago_ate is null or dia_da_fila() <= pago_ate + 5) from clientes where id = p_cliente), false)
$$;
revoke execute on function public.eh_club(uuid) from public, anon, authenticated;

-- anda um ciclo. O atraso não muda a data de renovação; pagamento repetido do mesmo ciclo não anda duas vezes
create or replace function public.renovar_plano(p_cliente uuid, p_plano text, p_dia date) returns void
language plpgsql security definer set search_path = public as $$
declare c clientes;
begin
  select * into c from clientes where id = p_cliente for update;
  if c.ativo and c.plano = p_plano and c.inicio is not null then
    if c.pago_ate is null then
      update clientes set pago_ate = proximo_vencimento(c.inicio, greatest(p_dia, c.inicio)) where id = p_cliente;
    elsif c.pago_ate <= dia_da_fila() + 7 then
      update clientes set pago_ate = proximo_vencimento(c.inicio, c.pago_ate) where id = p_cliente;
    end if;
  else
    update clientes set plano = p_plano, inicio = p_dia, ativo = true, pago_ate = proximo_vencimento(p_dia, p_dia) where id = p_cliente;
  end if;
end $$;
revoke execute on function public.renovar_plano(uuid, text, date), public.proximo_vencimento(date, date) from public, anon, authenticated;

create or replace function public.conferir_pagamento(p_id bigint, p_pago boolean, p_data date default null) returns void
language plpgsql security definer set search_path = public as $$
declare g pagamentos; dia date := coalesce(p_data, (now() at time zone 'America/Recife')::date);
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode conferir pagamento'; end if;
  if dia > (now() at time zone 'America/Recife')::date then raise exception 'A data do pagamento não pode ser no futuro'; end if;
  update pagamentos set status = case when p_pago then 'pago' else 'cancelado' end, pago_em = case when p_pago then dia end
    where id = p_id and status = 'aberto' returning * into g;
  if not found or not p_pago or g.tipo not like 'plano%' then return; end if;
  perform renovar_plano(g.cliente_id, substr(g.tipo, 7), dia);
end $$;

-- mensalidade que a InfinitePay cobrou sozinha: o barbeiro marca com a data em que o cliente pagou
create or replace function public.receber_mensalidade(p_cliente uuid, p_data date) returns void
language plpgsql security definer set search_path = public as $$
declare c clientes; t text;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode marcar pagamento'; end if;
  if p_data is null or p_data > (now() at time zone 'America/Recife')::date then raise exception 'Confira a data do pagamento'; end if;
  select * into c from clientes where id = p_cliente for update;
  if not found or not c.ativo or c.plano is null or c.inicio is null then raise exception 'Este cliente não tem plano ativo'; end if;
  if c.pago_ate > dia_da_fila() + 7 then raise exception 'Este ciclo já está pago até %', to_char(c.pago_ate - 1, 'DD/MM/YYYY'); end if;
  t := 'plano_' || c.plano;
  update pagamentos set status = 'pago', pago_em = p_data where cliente_id = p_cliente and tipo = t and status = 'aberto';
  if not found then
    insert into pagamentos (cliente_id, tipo, valor, status, pago_em)
    values (p_cliente, t, case c.plano when 'combo' then 150 else 120 end, 'pago', p_data);
  end if;
  perform renovar_plano(p_cliente, c.plano, p_data);
end $$;
revoke execute on function public.receber_mensalidade(uuid, date) from public, anon;
grant execute on function public.receber_mensalidade(uuid, date) to authenticated;

-- ===== Aceite do regulamento =====
-- Fica guardado quem aceitou, qual plano, valor, versão do texto e a hora. Ninguém muda nem apaga pelo site.
create table if not exists public.aceites (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.clientes on delete cascade,
  plano text not null check (plano in ('corte','combo')),
  valor numeric(8,2) not null,
  versao text not null check (length(versao) between 1 and 20),
  criado_em timestamptz not null default now(),
  unique (cliente_id, plano, versao)
);
alter table public.aceites enable row level security;
drop policy if exists "cliente ve os seus, admin ve todos" on public.aceites;
create policy "cliente ve os seus, admin ve todos" on public.aceites
  for select to authenticated using (cliente_id = auth.uid() or public.eh_admin());
revoke all on public.aceites from anon, authenticated;
grant select on public.aceites to authenticated;

create or replace function public.aceitar_regulamento(p_plano text, p_versao text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_plano is null or p_plano not in ('corte','combo') then raise exception 'Escolha o plano'; end if;
  insert into aceites (cliente_id, plano, valor, versao)
  values (auth.uid(), p_plano, case p_plano when 'combo' then 150 else 120 end, p_versao)
  on conflict (cliente_id, plano, versao) do nothing;
end $$;
revoke execute on function public.aceitar_regulamento(text, text) from public, anon;
grant execute on function public.aceitar_regulamento(text, text) to authenticated;

notify pgrst, 'reload schema';
