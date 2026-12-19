-- Enyto Club: cole tudo no Supabase > SQL Editor e clique em Run (uma vez só).

create table if not exists public.clientes (
  id uuid primary key references auth.users on delete cascade,
  nome text not null default '',
  telefone text not null default '',
  plano text check (plano in ('corte','combo')),
  inicio date,
  ativo boolean not null default false,
  admin boolean not null default false,
  criado_em timestamptz not null default now()
);

create table if not exists public.usos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.clientes on delete cascade,
  servico text not null,
  tipo text not null default 'plano' check (tipo in ('plano','avulso')),
  data timestamptz not null default now(),
  registrado_por uuid references auth.users
);
create index if not exists usos_cliente_data on public.usos (cliente_id, data desc);

-- quem é admin (o Ênio)
create or replace function public.eh_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select admin from public.clientes where id = auth.uid()), false)
$$;

alter table public.clientes enable row level security;
alter table public.usos enable row level security;

drop policy if exists "cliente ve o seu, admin ve todos" on public.clientes;
create policy "cliente ve o seu, admin ve todos" on public.clientes
  for select using (id = auth.uid() or public.eh_admin());
drop policy if exists "so admin altera" on public.clientes;
create policy "so admin altera" on public.clientes
  for update using (public.eh_admin()) with check (public.eh_admin());

drop policy if exists "cliente ve seus usos, admin ve todos" on public.usos;
create policy "cliente ve seus usos, admin ve todos" on public.usos
  for select using (cliente_id = auth.uid() or public.eh_admin());
drop policy if exists "so admin registra uso" on public.usos;
create policy "so admin registra uso" on public.usos
  for insert with check (public.eh_admin());
drop policy if exists "so admin apaga uso" on public.usos;
create policy "so admin apaga uso" on public.usos
  for delete using (public.eh_admin());

-- cria a ficha do cliente quando ele faz o cadastro no site
create or replace function public.novo_cliente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.clientes (id, nome, telefone)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'nome', ''),
          coalesce(new.raw_user_meta_data->>'telefone', ''));
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.novo_cliente();


-- ===== Lista da noite: "vou hoje" (seg a sex, a partir das 20h, por ordem da lista) =====
create table if not exists public.presencas (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.clientes on delete cascade,
  dia date not null default (now() at time zone 'America/Recife')::date,
  status text not null default 'confirmado' check (status in ('confirmado','atendido','faltou','recusado')),
  aceito boolean not null default false,       -- o barbeiro confirmou que vai atender
  evento_id text,                              -- id do evento no Google Agenda
  criado_em timestamptz not null default now(),
  unique (cliente_id, dia)
);
alter table public.presencas enable row level security;
drop policy if exists "cliente ve a sua, admin ve todas" on public.presencas;
create policy "cliente ve a sua, admin ve todas" on public.presencas
  for select using (cliente_id = auth.uid() or public.eh_admin());
drop policy if exists "admin altera presenca" on public.presencas;
create policy "admin altera presenca" on public.presencas
  for update using (public.eh_admin()) with check (public.eh_admin());
drop policy if exists "admin poe na lista" on public.presencas;
create policy "admin poe na lista" on public.presencas
  for insert with check (public.eh_admin());
drop policy if exists "admin apaga presenca" on public.presencas;
create policy "admin apaga presenca" on public.presencas
  for delete using (public.eh_admin());

-- o cliente entra na lista de hoje (só de segunda a sexta)
create or replace function public.entrar_na_lista() returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := (now() at time zone 'America/Recife')::date;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if extract(isodow from hoje) > 5 then raise exception 'A lista abre de segunda a sexta'; end if;
  insert into presencas (cliente_id, dia) values (auth.uid(), hoje)
  on conflict (cliente_id, dia) do update set status = 'confirmado', aceito = false, criado_em = now()
  where presencas.status = 'faltou';
end $$;

-- o cliente sai da lista de hoje
create or replace function public.sair_da_lista() returns void
language sql security definer set search_path = public as $$
  delete from presencas where cliente_id = auth.uid()
    and dia = (now() at time zone 'America/Recife')::date and status = 'confirmado';
$$;

-- quantas pessoas na lista de hoje e a posição do cliente (sem mostrar nomes)
create or replace function public.lista_hoje() returns json
language sql security definer set search_path = public stable as $$
  with l as (
    select cliente_id, status, row_number() over (order by criado_em) as pos
    from presencas where dia = (now() at time zone 'America/Recife')::date and status in ('confirmado','atendido')
  ), eu as (
    select status, aceito from presencas
    where dia = (now() at time zone 'America/Recife')::date and cliente_id = auth.uid()
  )
  select json_build_object(
    'total', (select count(*) from l),
    'na_frente', (select count(*) from l where status = 'confirmado'
                  and pos < coalesce((select pos from l where cliente_id = auth.uid()), 0)),
    'posicao', (select pos from l where cliente_id = auth.uid()),
    'status', (select status from eu),
    'aceito', (select aceito from eu)
  );
$$;
grant execute on function public.entrar_na_lista(), public.sair_da_lista(), public.lista_hoje() to authenticated;

-- DEPOIS que o Ênio fizer o cadastro dele pelo site, rode só a linha abaixo
-- trocando o e-mail, para ele virar administrador:
-- update public.clientes set admin = true where id = (select id from auth.users where email = 'email-do-enio@exemplo.com');

-- ===== Permissões (projetos novos do Supabase não liberam as tabelas sozinhos) =====
grant usage on schema public to anon, authenticated;
grant select, update on public.clientes to authenticated;
grant select, insert, delete on public.usos to authenticated;
grant select, insert, update, delete on public.presencas to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.eh_admin() to authenticated;
