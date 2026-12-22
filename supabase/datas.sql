-- ===== Escolher a noite: entrar na fila de outro dia =====
-- Rode no Supabase > SQL Editor DEPOIS de fila.sql, clientes.sql, fidelidade.sql e assinatura.sql, e ANTES de publicar o site novo.
-- Só acrescenta e pode rodar mais de uma vez. Se rodar o fila.sql ou o clientes.sql de novo, rode o assinatura.sql e este por último.

do $$ begin
  if to_regprocedure('public.fila_agora()') is null or to_regprocedure('public.renovar_plano(uuid, text, date)') is null then
    raise exception 'Rode primeiro o fila.sql, o clientes.sql, o fidelidade.sql e o assinatura.sql, e depois este arquivo.';
  end if;
end $$;

-- ajustes do painel
alter table public.fila_config add column if not exists confirmar_no_dia boolean not null default true;  -- quem reservou confirma que vem
alter table public.fila_config add column if not exists antecedencia int not null default 15 check (antecedencia between 0 and 60);  -- até quantos dias antes. 0 = só hoje
grant update (confirmar_no_dia, antecedencia) on public.fila_config to authenticated;

-- noites que o barbeiro fechou. folga = não atende; lotada = quem já está continua, ninguém novo entra
create table if not exists public.noites (
  dia date primary key,
  situacao text not null check (situacao in ('folga','lotada'))
);
alter table public.noites enable row level security;
drop policy if exists "so admin ve e muda" on public.noites;
create policy "so admin ve e muda" on public.noites
  for all to authenticated using (public.eh_admin()) with check (public.eh_admin());
revoke all on public.noites from anon, authenticated;
grant select, insert, update, delete on public.noites to authenticated;
drop trigger if exists fila_mexeu on public.noites;
create trigger fila_mexeu after insert or update or delete on public.noites
  for each statement execute function public.fila_mexeu();

-- última senha de cada noite: com várias noites abertas, cada uma tem a sua contagem
create table if not exists public.senhas (dia date primary key, ult int not null);
alter table public.senhas enable row level security;
revoke all on public.senhas from anon, authenticated;

-- já passou das 20h desta noite (a noite vai até as 4h)
create or replace function public.fila_comecou() returns boolean
language sql stable set search_path = public as $$
  select ((now() at time zone 'America/Recife') - interval '4 hours')::time >= time '16:00'
$$;
revoke execute on function public.fila_comecou() from public, anon, authenticated;

-- o mesmo de fila.sql; muda só a contagem da senha, agora por noite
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
    -- quem já tem bilhete nesta noite (faltou e voltou) fica com o mesmo número
    select senha into num from presencas where cliente_id = new.cliente_id and dia = new.dia;
    if num is null then
      insert into senhas as s (dia, ult) values (new.dia, 1 + greatest(
          (select case when senha_dia = new.dia then senha_ult else 0 end from fila_config where id = 1),
          (select coalesce(max(senha), 0) from presencas where dia = new.dia)))
        on conflict (dia) do update set ult = greatest(s.ult + 1, excluded.ult) returning ult into num;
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

-- o mesmo de fila.sql, respeitando também a noite fechada pela data
create or replace function public.entrar_na_fila(p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila();
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_servico is null or p_servico not in ('corte','combo') then raise exception 'Escolha o serviço'; end if;
  if extract(isodow from hoje) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  if exists (select 1 from fila_config where fechada_dia = hoje) or exists (select 1 from noites where dia = hoje) then
    raise exception 'A fila de hoje está fechada'; end if;
  insert into presencas (cliente_id, dia, servico, aceito, criado_em)
  values (auth.uid(), hoje, p_servico, true, clock_timestamp())
  on conflict (cliente_id, dia) do update
    set status = 'confirmado', aceito = true, servico = excluded.servico, chamado_em = null, criado_em = excluded.criado_em
    where presencas.status = 'faltou';
end $$;

-- entra na fila de uma noite que ainda vai chegar. p_servico: corte, combo ou combinado (o valor vem do banco).
-- aceito = false até o cliente confirmar, no dia, que vem
create or replace function public.reservar_noite(p_dia date, p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila(); k combinados; c fila_config;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_servico is null or p_servico not in ('corte','combo','combinado') then raise exception 'Escolha o serviço'; end if;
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

create or replace function public.cancelar_noite(p_dia date) returns void
language sql security definer set search_path = public as $$
  delete from presencas where cliente_id = auth.uid() and dia = p_dia and dia > dia_da_fila() and status = 'confirmado';
$$;

-- no dia, o cliente diz que vem. Até as 20h mantém o lugar; depois, entra no fim (assinante, com a preferência dele)
create or replace function public.confirmar_noite() returns void
language plpgsql security definer set search_path = public as $$
declare p presencas; c fila_config;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  select * into c from fila_config where id = 1 for update;
  select * into p from presencas where cliente_id = auth.uid() and dia = dia_da_fila() and status = 'confirmado' and chamado_em is null and not aceito;
  if not found then return; end if;
  if exists (select 1 from noites where dia = p.dia and situacao = 'folga') then raise exception 'Hoje não vai ter atendimento'; end if;
  if c.confirmar_no_dia and fila_comecou() then
    update presencas set aceito = true, criado_em = clock_timestamp() where id = p.id;
    update presencas set descricao = p.descricao, pessoas = p.pessoas, valor = p.valor, minutos = p.minutos where id = p.id;
  else
    update presencas set aceito = true where id = p.id;
  end if;
end $$;

-- chama o primeiro que confirmou; quem reservou e não confirmou é pulado, sem sair da lista
create or replace function public.fila_chamar() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode chamar'; end if;
  perform 1 from fila_config where id = 1 for update;   -- um toque de cada vez
  if exists (select 1 from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is not null) then return; end if;
  update presencas set chamado_em = now(), aceito = true where id = (
    select id from presencas where dia = dia_da_fila() and status = 'confirmado'
      and (aceito or not (select confirmar_no_dia from fila_config where id = 1)) order by ordem, id limit 1);
end $$;

-- o barbeiro mudou o combinado: vale para hoje e para as próximas noites
create or replace function public.combinado_mudou() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update presencas set servico = new.servico, descricao = new.descricao, pessoas = new.pessoas, valor = new.valor, minutos = new.minutos
    where cliente_id = new.cliente_id and dia >= dia_da_fila() and status = 'confirmado' and valor is not null;
  return null;
end $$;

-- o mesmo de clientes.sql, com as próximas noites. Dos outros clientes mostra só senha, serviço, pessoas e tempo.
-- Depois das 20h, quem não confirmou não conta na espera de ninguém.
create or replace function public.fila_agora() returns json
language sql security definer set search_path = public stable as $$
  with c as (select * from fila_config where id = 1),
  f as (select p.* from presencas p, c where p.dia = dia_da_fila() and p.status = 'confirmado' and p.chamado_em is null
        and (p.aceito or not c.confirmar_no_dia or not fila_comecou()))
  select json_build_object(
    'dia_util', extract(isodow from dia_da_fila()) <= 5,
    'aberta', c.fechada_dia is distinct from dia_da_fila() and not exists (select 1 from noites where dia = dia_da_fila()),
    'folga', exists (select 1 from noites where dia = dia_da_fila() and situacao = 'folga'),
    'min_corte', c.min_corte, 'min_combo', c.min_combo, 'confirmar_no_dia', c.confirmar_no_dia,
    'cadeira', (select json_build_object('servico', servico, 'desde', chamado_em, 'senha', senha, 'pessoas', pessoas, 'minutos', minutos, 'club', eh_club(cliente_id))
                from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is not null order by chamado_em limit 1),
    'fila', coalesce((select json_agg(json_build_object('servico', servico, 'senha', senha, 'pessoas', pessoas, 'minutos', minutos,
                  'eu', coalesce(cliente_id = auth.uid(), false), 'club', eh_club(cliente_id)) order by ordem, id) from f), '[]'::json),
    'entrada', (select count(*) from f where ordem <= fila_apos(dia_da_fila(), eh_club(auth.uid()))),
    'eu', (select json_build_object('status', status, 'servico', servico, 'senha', senha, 'chamado', chamado_em is not null,
                  'descricao', descricao, 'pessoas', pessoas, 'valor', valor, 'aceito', aceito)
           from presencas where dia = dia_da_fila() and cliente_id = auth.uid()),
    'combinado', (select row_to_json(k) from (select descricao, servico, pessoas, valor, minutos from combinados where cliente_id = auth.uid()) k),
    'noites', coalesce((select json_agg(json_build_object('dia', d::date, 'situacao', n.situacao,
                  'pessoas', (select coalesce(sum(pessoas), 0) from presencas where dia = d::date and status = 'confirmado')) order by d)
                from generate_series(dia_da_fila() + 1, dia_da_fila() + c.antecedencia, interval '1 day') d
                left join noites n on n.dia = d::date where extract(isodow from d) <= 5), '[]'::json),
    'reservas', coalesce((select json_agg(json_build_object('dia', p.dia, 'status', p.status, 'servico', p.servico, 'senha', p.senha,
                  'descricao', p.descricao, 'pessoas', p.pessoas, 'valor', p.valor,
                  'folga', exists (select 1 from noites n where n.dia = p.dia and n.situacao = 'folga'),
                  'frente', (select coalesce(sum(o.pessoas), 0) from presencas o where o.dia = p.dia and o.status = 'confirmado' and (o.ordem, o.id) < (p.ordem, p.id))) order by p.dia)
                from presencas p where p.cliente_id = auth.uid() and p.dia > dia_da_fila() and p.status in ('confirmado','recusado')), '[]'::json)
  ) from c
$$;

revoke execute on function public.reservar_noite(date, text), public.cancelar_noite(date), public.confirmar_noite() from public, anon;
grant execute on function public.reservar_noite(date, text), public.cancelar_noite(date), public.confirmar_noite() to authenticated;

notify pgrst, 'reload schema';
