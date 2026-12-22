-- ===== Clientes: preço combinado, dados do cadastro e pagamentos =====
-- Ex.: a mãe entra na fila uma vez só para os dois filhos e já vê R$ 60 em vez de R$ 80.
-- Rode no Supabase > SQL Editor DEPOIS do fila.sql. Só acrescenta e pode rodar mais de uma vez.

do $$ begin
  if to_regprocedure('public.fila_hoje()') is null then
    raise exception 'Rode primeiro o fila.sql e depois este arquivo.';
  end if;
end $$;

-- um combinado por cliente; só o barbeiro cria e muda
create table if not exists public.combinados (
  cliente_id uuid primary key references public.clientes on delete cascade,
  descricao text not null check (length(trim(descricao)) between 1 and 60),
  servico text not null default 'corte' check (servico in ('corte','combo')),
  pessoas int not null default 1 check (pessoas between 1 and 8),
  valor numeric(8,2) not null check (valor >= 0),      -- total, para todos juntos
  minutos int not null default 30 check (minutos between 5 and 480)  -- total, para todos juntos
);
alter table public.combinados enable row level security;
drop policy if exists "cliente ve o seu, admin ve todos" on public.combinados;
create policy "cliente ve o seu, admin ve todos" on public.combinados
  for select to authenticated using (cliente_id = auth.uid() or public.eh_admin());
drop policy if exists "so admin muda" on public.combinados;
create policy "so admin muda" on public.combinados
  for all to authenticated using (public.eh_admin()) with check (public.eh_admin());
revoke all on public.combinados from anon, authenticated;
grant select, insert, update, delete on public.combinados to authenticated;

-- cópia do combinado no lugar da fila (vazio = atendimento normal)
alter table public.presencas add column if not exists descricao text;
alter table public.presencas add column if not exists pessoas int not null default 1;
alter table public.presencas add column if not exists valor numeric(8,2);
alter table public.presencas add column if not exists minutos int;

-- quem faltou e entra de novo começa como atendimento normal
create or replace function public.fila_limpa_combinado() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.criado_em is distinct from old.criado_em then
    new.descricao := null; new.pessoas := 1; new.valor := null; new.minutos := null;
  end if;
  return new;
end $$;
drop trigger if exists fila_limpa_combinado on public.presencas;
create trigger fila_limpa_combinado before update on public.presencas
  for each row execute function public.fila_limpa_combinado();

-- entra na fila com o combinado. O valor vem do banco, nunca do celular.
-- sem p_cliente: o próprio cliente. com p_cliente: o barbeiro pondo o cliente na fila.
create or replace function public.entrar_combinado(p_cliente uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare c combinados; quem uuid := coalesce(p_cliente, auth.uid());
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if quem <> auth.uid() and not eh_admin() then raise exception 'Só o barbeiro pode fazer isso'; end if;
  select * into c from combinados where cliente_id = quem;
  if not found then raise exception 'Este combinado não existe mais. Atualize a página.'; end if;
  if p_cliente is null then
    perform entrar_na_fila(c.servico);
  else
    insert into presencas (cliente_id, dia, servico, aceito, criado_em)
    values (quem, dia_da_fila(), c.servico, true, clock_timestamp())
    on conflict (cliente_id, dia) do update
      set status = 'confirmado', aceito = true, servico = excluded.servico, chamado_em = null, criado_em = excluded.criado_em
      where presencas.status <> 'confirmado';
  end if;
  update presencas set servico = c.servico, descricao = c.descricao, pessoas = c.pessoas, valor = c.valor, minutos = c.minutos
    where cliente_id = quem and dia = dia_da_fila() and status = 'confirmado' and chamado_em is null;
end $$;

-- o barbeiro mudou o combinado: quem já está na fila vê o valor novo
create or replace function public.combinado_mudou() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update presencas set servico = new.servico, descricao = new.descricao, pessoas = new.pessoas, valor = new.valor, minutos = new.minutos
    where cliente_id = new.cliente_id and dia = dia_da_fila() and status = 'confirmado' and valor is not null;
  return null;
end $$;
drop trigger if exists combinado_mudou on public.combinados;
create trigger combinado_mudou after insert or update on public.combinados
  for each row execute function public.combinado_mudou();

-- o mesmo que fila_hoje(), contando quantas pessoas há em cada lugar.
-- Dos outros clientes mostra só senha, serviço, pessoas e tempo: nunca nome nem valor.
create or replace function public.fila_agora() returns json
language sql security definer set search_path = public stable as $$
  select json_build_object(
    'dia_util', extract(isodow from dia_da_fila()) <= 5,
    'aberta', c.fechada_dia is distinct from dia_da_fila(),
    'min_corte', c.min_corte, 'min_combo', c.min_combo,
    'cadeira', (select json_build_object('servico', servico, 'desde', chamado_em, 'senha', senha, 'pessoas', pessoas, 'minutos', minutos, 'club', eh_club(cliente_id))
                from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is not null order by chamado_em limit 1),
    'fila', coalesce((select json_agg(json_build_object('servico', servico, 'senha', senha, 'pessoas', pessoas, 'minutos', minutos,
                  'eu', coalesce(cliente_id = auth.uid(), false), 'club', eh_club(cliente_id)) order by ordem, id)
                from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is null), '[]'::json),
    'entrada', (select count(*) from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is null
                and ordem <= fila_apos(dia_da_fila(), eh_club(auth.uid()))),
    'eu', (select json_build_object('status', status, 'servico', servico, 'senha', senha, 'chamado', chamado_em is not null,
                  'descricao', descricao, 'pessoas', pessoas, 'valor', valor)
           from presencas where dia = dia_da_fila() and cliente_id = auth.uid()),
    'combinado', (select row_to_json(k) from (select descricao, servico, pessoas, valor, minutos from combinados where cliente_id = auth.uid()) k)
  ) from fila_config c where c.id = 1
$$;

-- e-mail de cada cadastro, só para o barbeiro ajudar quem esqueceu
create or replace function public.emails_dos_clientes() returns table (id uuid, email text)
language plpgsql security definer set search_path = public stable as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode ver os e-mails'; end if;
  return query select u.id, u.email::text from auth.users u;
end $$;
revoke execute on function public.emails_dos_clientes() from public, anon;
grant execute on function public.emails_dos_clientes() to authenticated;

revoke execute on function public.entrar_combinado(uuid), public.fila_agora(), public.combinado_mudou(), public.fila_limpa_combinado() from public, anon;
grant execute on function public.entrar_combinado(uuid), public.fila_agora() to authenticated;

-- ===== Data de nascimento no cadastro =====
alter table public.clientes add column if not exists nascimento date;

-- lê a data que veio do cadastro; data inválida vira vazio, para nunca travar o cadastro
create or replace function public.data_nascimento(p text) returns date
language plpgsql stable set search_path = public as $$
declare d date;
begin
  if p is null or p !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
  d := p::date;
  return case when d between date '1900-01-01' and current_date then d end;
exception when others then return null;
end $$;

create or replace function public.novo_cliente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.clientes (id, nome, telefone, nascimento)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'nome', ''),
          coalesce(new.raw_user_meta_data->>'telefone', ''),
          data_nascimento(new.raw_user_meta_data->>'nascimento'));
  return new;
end $$;

-- quem se cadastrou pelo site novo antes deste arquivo rodar
update public.clientes c set nascimento = public.data_nascimento(u.raw_user_meta_data->>'nascimento')
  from auth.users u where u.id = c.id and c.nascimento is null and u.raw_user_meta_data ? 'nascimento';

-- cliente antigo completa o que falta. A data só entra se estiver vazia; depois, só o barbeiro muda
create or replace function public.completar_cadastro(p_telefone text, p_nascimento date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if length(regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g')) not between 10 and 13 then raise exception 'Confira o WhatsApp com DDD'; end if;
  if data_nascimento(p_nascimento::text) is null then raise exception 'Confira a data de nascimento'; end if;
  update clientes set telefone = left(trim(p_telefone), 30), nascimento = coalesce(nascimento, p_nascimento) where id = auth.uid();
end $$;

-- ===== Pagamentos pelo site =====
-- A InfinitePay não avisa o site. O toque em Pagar fica aqui como "aberto" e o barbeiro confere e marca.
create table if not exists public.pagamentos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.clientes on delete cascade,
  tipo text not null check (tipo in ('corte','combo','plano_corte','plano_combo')),
  valor numeric(8,2) not null,
  status text not null default 'aberto' check (status in ('aberto','pago','cancelado')),
  criado_em timestamptz not null default now(),
  pago_em date
);
create unique index if not exists pagamentos_um_aberto on public.pagamentos (cliente_id, tipo) where status = 'aberto';
alter table public.pagamentos enable row level security;
drop policy if exists "cliente ve os seus, admin ve todos" on public.pagamentos;
create policy "cliente ve os seus, admin ve todos" on public.pagamentos
  for select to authenticated using (cliente_id = auth.uid() or public.eh_admin());
revoke all on public.pagamentos from anon, authenticated;
grant select on public.pagamentos to authenticated;

-- avisa o painel na hora
drop trigger if exists fila_mexeu on public.pagamentos;
create trigger fila_mexeu after insert or update on public.pagamentos
  for each statement execute function public.fila_mexeu();

create or replace function public.iniciar_pagamento(p_tipo text) returns void
language plpgsql security definer set search_path = public as $$
declare v numeric := case p_tipo when 'corte' then 40 when 'combo' then 50 when 'plano_corte' then 120 when 'plano_combo' then 150 end;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if v is null then raise exception 'Escolha o que vai pagar'; end if;
  insert into pagamentos (cliente_id, tipo, valor) values (auth.uid(), p_tipo, v)
  on conflict (cliente_id, tipo) where status = 'aberto' do update set criado_em = now(), valor = excluded.valor;
end $$;

-- o barbeiro conferiu na InfinitePay. Plano pago já fica ativo; quem só renova mantém a data de adesão
create or replace function public.conferir_pagamento(p_id bigint, p_pago boolean, p_data date default null) returns void
language plpgsql security definer set search_path = public as $$
declare g pagamentos; pl text; dia date := coalesce(p_data, (now() at time zone 'America/Recife')::date);
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode conferir pagamento'; end if;
  if dia > (now() at time zone 'America/Recife')::date then raise exception 'A data do pagamento não pode ser no futuro'; end if;
  update pagamentos set status = case when p_pago then 'pago' else 'cancelado' end, pago_em = case when p_pago then dia end
    where id = p_id and status = 'aberto' returning * into g;
  if not found or not p_pago or g.tipo not like 'plano%' then return; end if;
  pl := substr(g.tipo, 7);
  update clientes set inicio = case when ativo and plano = pl and inicio is not null then inicio else dia end, plano = pl, ativo = true
    where id = g.cliente_id;
end $$;

revoke execute on function public.data_nascimento(text), public.completar_cadastro(text, date), public.iniciar_pagamento(text),
  public.conferir_pagamento(bigint, boolean, date) from public, anon;
grant execute on function public.completar_cadastro(text, date), public.iniciar_pagamento(text),
  public.conferir_pagamento(bigint, boolean, date) to authenticated;

notify pgrst, 'reload schema';
