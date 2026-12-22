-- ===== Fila online em tempo real =====
-- Cole tudo no Supabase > SQL Editor e clique em Run, ANTES de publicar o site novo.
-- Só acrescenta: não apaga nada, o site antigo continua funcionando e pode rodar mais de uma vez.

alter table public.presencas add column if not exists servico text check (servico in ('corte','combo'));
alter table public.presencas add column if not exists chamado_em timestamptz;  -- está na cadeira
alter table public.presencas add column if not exists nome text;               -- quem chegou sem cadastro
alter table public.presencas alter column cliente_id drop not null;
alter table public.presencas drop constraint if exists presencas_tem_nome;
alter table public.presencas add constraint presencas_tem_nome check (cliente_id is not null or length(trim(nome)) > 0);

-- a noite vai até as 4h: quem está na fila não some à meia-noite
create or replace function public.dia_da_fila() returns date
language sql stable set search_path = public as $$
  select ((now() at time zone 'America/Recife') - interval '4 hours')::date
$$;

-- ajustes da fila (uma linha só). mexeu_em muda a cada movimento e avisa os celulares na hora
create table if not exists public.fila_config (
  id int primary key default 1 check (id = 1),
  min_corte int not null default 30 check (min_corte between 5 and 180),
  min_combo int not null default 30 check (min_combo between 5 and 180),
  fechada_dia date,                          -- fechada só neste dia; no outro abre sozinha
  mexeu_em timestamptz not null default now()
);
insert into public.fila_config (id) values (1) on conflict do nothing;
alter table public.fila_config enable row level security;
drop policy if exists "logado ve a config" on public.fila_config;
create policy "logado ve a config" on public.fila_config for select to authenticated using (true);
drop policy if exists "admin muda a config" on public.fila_config;
create policy "admin muda a config" on public.fila_config
  for update to authenticated using (public.eh_admin()) with check (public.eh_admin());
revoke all on public.fila_config from anon, authenticated;
grant select on public.fila_config to authenticated;
grant update (min_corte, min_combo, fechada_dia) on public.fila_config to authenticated;

create or replace function public.fila_mexeu() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update fila_config set mexeu_em = clock_timestamp() where id = 1;
  return null;
end $$;
drop trigger if exists fila_mexeu on public.presencas;
create trigger fila_mexeu after insert or update or delete on public.presencas
  for each statement execute function public.fila_mexeu();

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'fila_config') then
    alter publication supabase_realtime add table public.fila_config;
  end if;
end $$;

-- assinante do Enyto Club com plano ativo (ganha a coroa na fila)
create or replace function public.eh_club(p_cliente uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select ativo and plano is not null and inicio is not null from clientes where id = p_cliente), false)
$$;
revoke execute on function public.eh_club(uuid) from public, anon, authenticated;

-- ----- ordem da fila -----
-- assinante entra na frente dos avulsos que esperam, atrás dos outros assinantes.
-- fixo = avulso que o barbeiro passou na frente de assinante: quem chega depois não passa por ele.
alter table public.presencas add column if not exists ordem double precision;
alter table public.presencas add column if not exists fixo boolean not null default false;
-- senha = número do bilhete: 1, 2, 3... a cada noite. Não muda quando a ordem muda nem se repete se alguém sair
alter table public.presencas add column if not exists senha int;
alter table public.fila_config add column if not exists senha_dia date;
alter table public.fila_config add column if not exists senha_ult int not null default 0;
update public.presencas p set senha = n.senha
  from (select id, row_number() over (partition by dia order by criado_em, id) as senha from public.presencas) n
  where n.id = p.id and p.senha is null;
update public.presencas set ordem = extract(epoch from criado_em) where ordem is null;

-- depois de qual ponto da fila entra quem chegar agora
create or replace function public.fila_apos(p_dia date, p_club boolean) returns double precision
language sql security definer set search_path = public stable as $$
  select coalesce(max(ordem), '-infinity') from presencas
  where dia = p_dia and (not p_club or (status = 'confirmado' and chamado_em is null and (fixo or eh_club(cliente_id))))
$$;
revoke execute on function public.fila_apos(date, boolean) from public, anon, authenticated;

create or replace function public.fila_ordem() returns trigger
language plpgsql security definer set search_path = public as $$
declare antes double precision; depois double precision; num int;
begin
  if tg_op = 'UPDATE' and new.criado_em is not distinct from old.criado_em then return new; end if;
  perform 1 from fila_config where id = 1 for update;   -- uma entrada de cada vez
  antes := fila_apos(new.dia, eh_club(new.cliente_id));
  select min(ordem) into depois from presencas
    where dia = new.dia and status = 'confirmado' and chamado_em is null and ordem > antes and id <> new.id;
  if tg_op = 'INSERT' then
    -- quem já tem bilhete hoje (faltou e voltou) fica com o mesmo número
    select senha into num from presencas where cliente_id = new.cliente_id and dia = new.dia;
    if num is null then
      update fila_config c set senha_dia = new.dia, senha_ult = 1 + greatest(
        case when c.senha_dia = new.dia then c.senha_ult else 0 end,
        (select coalesce(max(senha), 0) from presencas where dia = new.dia))
      where id = 1 returning senha_ult into num;
    end if;
    new.senha := num;
  end if;
  new.fixo := false;
  new.ordem := case
    when depois is null then greatest((select coalesce(max(ordem), 0) from presencas where dia = new.dia), 0) + 1
    when antes = '-infinity' then depois - 1
    else (antes + depois) / 2 end;
  return new;
end $$;
revoke execute on function public.fila_ordem() from public, anon, authenticated;
drop trigger if exists fila_ordem on public.presencas;
create trigger fila_ordem before insert or update on public.presencas
  for each row execute function public.fila_ordem();

-- o cliente entra na fila com o serviço escolhido
create or replace function public.entrar_na_fila(p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila();
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_servico is null or p_servico not in ('corte','combo') then raise exception 'Escolha o serviço'; end if;
  if extract(isodow from hoje) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  if exists (select 1 from fila_config where fechada_dia = hoje) then raise exception 'A fila de hoje está fechada'; end if;
  insert into presencas (cliente_id, dia, servico, aceito, criado_em)
  values (auth.uid(), hoje, p_servico, true, clock_timestamp())
  on conflict (cliente_id, dia) do update
    set status = 'confirmado', aceito = true, servico = excluded.servico, chamado_em = null, criado_em = excluded.criado_em
    where presencas.status = 'faltou';
end $$;

create or replace function public.sair_da_fila() returns void
language sql security definer set search_path = public as $$
  delete from presencas where cliente_id = auth.uid() and dia = dia_da_fila()
    and status = 'confirmado' and chamado_em is null;
$$;

-- a fila de hoje para o cliente: senhas, serviços, posição e coroa, sem o nome de ninguém
create or replace function public.fila_hoje() returns json
language sql security definer set search_path = public stable as $$
  select json_build_object(
    'dia_util', extract(isodow from dia_da_fila()) <= 5,
    'aberta', c.fechada_dia is distinct from dia_da_fila(),
    'min_corte', c.min_corte, 'min_combo', c.min_combo,
    'cadeira', (select json_build_object('servico', servico, 'desde', chamado_em, 'senha', senha, 'club', eh_club(cliente_id)) from presencas
                where dia = dia_da_fila() and status = 'confirmado' and chamado_em is not null order by chamado_em limit 1),
    'fila', coalesce((select json_agg(json_build_object('servico', servico, 'senha', senha, 'eu', coalesce(cliente_id = auth.uid(), false), 'club', eh_club(cliente_id)) order by ordem, id)
                from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is null), '[]'::json),
    'entrada', (select count(*) from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is null
                and ordem <= fila_apos(dia_da_fila(), eh_club(auth.uid()))),   -- quantos ficam na frente de quem entrar agora
    'eu', (select json_build_object('status', status, 'servico', servico, 'senha', senha, 'chamado', chamado_em is not null)
           from presencas where dia = dia_da_fila() and cliente_id = auth.uid())
  ) from fila_config c where c.id = 1
$$;

-- ----- painel do barbeiro -----
create or replace function public.fila_chamar() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode chamar'; end if;
  perform 1 from fila_config where id = 1 for update;   -- um toque de cada vez
  if exists (select 1 from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is not null) then return; end if;
  update presencas set chamado_em = now(), aceito = true where id = (
    select id from presencas where dia = dia_da_fila() and status = 'confirmado' order by ordem, id limit 1);
end $$;

-- termina quem está na cadeira (atendido ou faltou), registra a visita e chama o próximo, tudo junto
create or replace function public.fila_concluir(p_id bigint, p_resultado text, p_tipo text default null, p_servico text default null) returns void
language plpgsql security definer set search_path = public as $$
declare cli uuid;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode finalizar'; end if;
  if p_resultado is null or p_resultado not in ('atendido','faltou') then raise exception 'Resultado inválido'; end if;
  perform 1 from fila_config where id = 1 for update;
  update presencas set status = p_resultado
    where id = p_id and status = 'confirmado' and chamado_em is not null returning cliente_id into cli;
  if not found then return; end if;                      -- já finalizado (toque duplo)
  if p_resultado = 'atendido' and cli is not null then
    insert into usos (cliente_id, tipo, servico, registrado_por) values (cli, p_tipo, p_servico, auth.uid());
  end if;
  perform fila_chamar();
end $$;

-- troca de lugar com quem está logo na frente
create or replace function public.fila_subir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare eu presencas; outro presencas;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode mudar a ordem'; end if;
  perform 1 from fila_config where id = 1 for update;
  select * into eu from presencas where id = p_id and status = 'confirmado' and chamado_em is null;
  if not found then return; end if;
  select * into outro from presencas where dia = eu.dia and status = 'confirmado' and chamado_em is null
    and (ordem, id) < (eu.ordem, eu.id) order by ordem desc, id desc limit 1;
  if not found then return; end if;
  update presencas set ordem = eu.ordem where id = outro.id;
  update presencas set ordem = outro.ordem, fixo = fixo or (not eh_club(eu.cliente_id) and (outro.fixo or eh_club(outro.cliente_id)))
    where id = eu.id;
end $$;

revoke execute on function public.entrar_na_fila(text), public.sair_da_fila(), public.fila_hoje(), public.fila_chamar(),
  public.fila_concluir(bigint,text,text,text), public.fila_subir(bigint), public.fila_mexeu() from public, anon;
grant execute on function public.dia_da_fila(), public.entrar_na_fila(text), public.sair_da_fila(), public.fila_hoje(),
  public.fila_chamar(), public.fila_concluir(bigint,text,text,text), public.fila_subir(bigint) to authenticated;

notify pgrst, 'reload schema';
