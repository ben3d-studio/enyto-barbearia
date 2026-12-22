-- ===== Cartão fidelidade dos avulsos =====
-- Rode no Supabase > SQL Editor DEPOIS do fila.sql e do clientes.sql, e ANTES de publicar o site novo.
-- Só acrescenta: não apaga nada e pode rodar mais de uma vez. O cartão nasce DESLIGADO: ligue no painel.

-- regras do cartão (uma linha só, mudadas no painel)
create table if not exists public.fidelidade_config (
  id int primary key default 1 check (id = 1),
  ligado boolean not null default false,
  meta int not null default 5 check (meta between 2 and 12),              -- serviços pagos para ganhar
  premio text not null default 'Corte grátis' check (length(trim(premio)) between 3 and 60),
  dias int[] not null default '{1,2,3}' check (cardinality(dias) > 0 and dias <@ '{1,2,3,4,5}'::int[]), -- 1 = segunda
  validade_dias int not null default 120 check (validade_dias between 30 and 365)  -- de cada carimbo
);
insert into public.fidelidade_config (id) values (1) on conflict do nothing;
alter table public.fidelidade_config enable row level security;
drop policy if exists "logado ve as regras" on public.fidelidade_config;
create policy "logado ve as regras" on public.fidelidade_config for select to authenticated using (true);
drop policy if exists "admin muda as regras" on public.fidelidade_config;
create policy "admin muda as regras" on public.fidelidade_config
  for update to authenticated using (public.eh_admin()) with check (public.eh_admin());
revoke all on public.fidelidade_config from anon, authenticated;
grant select on public.fidelidade_config to authenticated;
grant update (ligado, meta, premio, dias, validade_dias) on public.fidelidade_config to authenticated;

create table if not exists public.carimbos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.clientes on delete cascade,
  uso_id bigint unique references public.usos on delete cascade,   -- a visita que carimbou. Vazio = carimbo extra
  premio_id bigint references public.usos on delete set null,      -- o prêmio que gastou este carimbo
  dia date not null default public.dia_da_fila(),
  registrado_por uuid default auth.uid() references auth.users on delete set null
);
create index if not exists carimbos_cliente on public.carimbos (cliente_id, dia);
create index if not exists carimbos_premio on public.carimbos (premio_id);
alter table public.carimbos enable row level security;
drop policy if exists "cliente ve os seus, admin ve todos" on public.carimbos;
create policy "cliente ve os seus, admin ve todos" on public.carimbos
  for select to authenticated using (cliente_id = auth.uid() or public.eh_admin());
drop policy if exists "so admin carimba" on public.carimbos;
create policy "so admin carimba" on public.carimbos
  for insert to authenticated with check (public.eh_admin());
drop policy if exists "admin tira carimbo extra" on public.carimbos;
create policy "admin tira carimbo extra" on public.carimbos
  for delete to authenticated using (public.eh_admin() and uso_id is null and premio_id is null);
revoke all on public.carimbos from anon, authenticated;
grant select, delete on public.carimbos to authenticated;
grant insert (cliente_id) on public.carimbos to authenticated;

-- a visita também pode ser um prêmio
alter table public.usos drop constraint if exists usos_tipo_check;
alter table public.usos add constraint usos_tipo_check check (tipo in ('plano','avulso','premio'));

-- avulso registrado carimba sozinho; prêmio usado gasta os carimbos mais antigos.
-- Desfazer a visita tira o carimbo; desfazer o prêmio devolve os carimbos.
create or replace function public.fidelidade_uso() returns trigger
language plpgsql security definer set search_path = public as $$
declare c fidelidade_config; gastos int;
begin
  if new.tipo = 'plano' then return null; end if;
  select * into c from fidelidade_config where id = 1;
  if new.tipo = 'avulso' then
    if c.ligado and not eh_club(new.cliente_id) then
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
revoke execute on function public.fidelidade_uso() from public, anon, authenticated;
drop trigger if exists fidelidade_uso on public.usos;
create trigger fidelidade_uso after insert on public.usos
  for each row execute function public.fidelidade_uso();

notify pgrst, 'reload schema';
