-- ===== Preço combinado por cliente e ajuda com o cadastro =====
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

notify pgrst, 'reload schema';
