-- ===== Horários da noite: confirmar, abrir antes das 20h e avisar que vai fechar =====
-- Rode no Supabase > SQL Editor DEPOIS do notificacoes.sql e do marcar.sql. Pode rodar mais de uma vez.
-- Se rodar o datas.sql, o barba.sql, o notificacoes.sql ou o marcar.sql de novo, rode este outra vez.

do $$ begin
  if to_regprocedure('public.marcar_noite(uuid, date, text)') is null or to_regprocedure('public.avisos_ligar(boolean, text, text)') is null then
    raise exception 'Rode primeiro o notificacoes.sql e o marcar.sql, e depois este arquivo.';
  end if;
end $$;

-- até que horas quem reservou confirma (antes era sempre 20h, a hora de abrir)
alter table public.fila_config add column if not exists confirmar_ate time not null default '18:00' check (confirmar_ate between '08:00' and '20:00');
-- quando o barbeiro tocou em "Barbearia aberta", e até quando ainda entra gente. Só valem na noite em que foram marcados
alter table public.fila_config add column if not exists aberta_em timestamptz;
alter table public.fila_config add column if not exists fecha_em timestamptz;
grant update (confirmar_ate) on public.fila_config to authenticated;

-- a que noite pertence uma hora (a noite vai até as 4h)
create or replace function public.noite_de(p timestamptz) returns date
language sql stable set search_path = public as $$
  select ((p at time zone 'America/Recife') - interval '4 hours')::date
$$;

-- já passou da hora de confirmar nesta noite
create or replace function public.fila_prazo() returns boolean
language sql stable security definer set search_path = public as $$
  select ((now() at time zone 'America/Recife') - interval '4 hours')::time >= confirmar_ate - interval '4 hours' from fila_config where id = 1
$$;

-- a contagem para fechar terminou: ninguém novo entra hoje
create or replace function public.fila_encerrou() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(noite_de(fecha_em) = dia_da_fila() and fecha_em <= now(), false) from fila_config where id = 1
$$;
revoke execute on function public.noite_de(timestamptz), public.fila_prazo(), public.fila_encerrou() from public, anon, authenticated;

-- "Barbearia aberta": as previsões passam a contar de agora, e quem está na fila é avisado se for antes das 20h
create or replace function public.barbearia_abrir(p_aberta boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c fila_config; msgs jsonb;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode abrir'; end if;
  select * into c from fila_config where id = 1 for update;
  if not coalesce(p_aberta, false) then update fila_config set aberta_em = null where id = 1; return; end if;
  if noite_de(c.aberta_em) = dia_da_fila() then return; end if;   -- toque duplo não avisa duas vezes
  update fila_config set aberta_em = now() where id = 1;
  if fila_comecou() then return; end if;
  begin
    select jsonb_agg(jsonb_build_object('cliente', cliente_id, 'forte', true, 'titulo', 'A barbearia já abriu!',
      'texto', 'Hoje o atendimento começou mais cedo. Se só puder vir às 20h, seu lugar continua guardado.')) into msgs
      from presencas where dia = dia_da_fila() and status = 'confirmado' and chamado_em is null and cliente_id is not null;
    if msgs is not null then perform avisos_enviar(msgs); end if;
  exception when others then raise warning 'aviso de abertura: %', sqlerrm; end;   -- aviso com problema não impede de abrir
end $$;

-- "Vai fechar": quantos minutos ainda dá para entrar na fila. Vazio = para a contagem e deixa entrar
create or replace function public.barbearia_fechar(p_minutos int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode fechar'; end if;
  if p_minutos is not null and p_minutos not between 5 and 180 then raise exception 'Escolha de 5 a 180 minutos'; end if;
  update fila_config set fecha_em = now() + make_interval(mins => p_minutos) where id = 1;
end $$;
revoke execute on function public.barbearia_abrir(boolean), public.barbearia_fechar(int) from public, anon;
grant execute on function public.barbearia_abrir(boolean), public.barbearia_fechar(int) to authenticated;

-- as funções abaixo são as mesmas de antes, com os horários novos
create or replace function public.entrar_na_fila(p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila();
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_servico is null or p_servico not in ('corte','combo','barba') then raise exception 'Escolha o serviço'; end if;
  if extract(isodow from hoje) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  if exists (select 1 from fila_config where fechada_dia = hoje) or fila_encerrou() or exists (select 1 from noites where dia = hoje) then
    raise exception 'A fila de hoje está fechada'; end if;
  insert into presencas (cliente_id, dia, servico, aceito, criado_em)
  values (auth.uid(), hoje, p_servico, true, clock_timestamp())
  on conflict (cliente_id, dia) do update
    set status = 'confirmado', aceito = true, servico = excluded.servico, chamado_em = null, criado_em = excluded.criado_em
    where presencas.status = 'faltou';
end $$;

create or replace function public.confirmar_noite() returns void
language plpgsql security definer set search_path = public as $$
declare p presencas; c fila_config;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  select * into c from fila_config where id = 1 for update;
  select * into p from presencas where cliente_id = auth.uid() and dia = dia_da_fila() and status = 'confirmado' and chamado_em is null and not aceito;
  if not found then return; end if;
  if exists (select 1 from noites where dia = p.dia and situacao = 'folga') then raise exception 'Hoje não vai ter atendimento'; end if;
  if c.confirmar_no_dia and fila_prazo() then
    update presencas set aceito = true, criado_em = clock_timestamp() where id = p.id;
    update presencas set descricao = p.descricao, pessoas = p.pessoas, valor = p.valor, minutos = p.minutos where id = p.id;
  else
    update presencas set aceito = true where id = p.id;
  end if;
end $$;

create or replace function public.fila_agora() returns json
language sql security definer set search_path = public stable as $$
  with c as (select * from fila_config where id = 1),
  f as (select p.* from presencas p, c where p.dia = dia_da_fila() and p.status = 'confirmado' and p.chamado_em is null
        and (p.aceito or not c.confirmar_no_dia or not fila_prazo()))
  select json_build_object(
    'dia_util', extract(isodow from dia_da_fila()) <= 5,
    'aberta', c.fechada_dia is distinct from dia_da_fila() and not fila_encerrou() and not exists (select 1 from noites where dia = dia_da_fila()),
    'folga', exists (select 1 from noites where dia = dia_da_fila() and situacao = 'folga'),
    'min_corte', c.min_corte, 'min_combo', c.min_combo, 'confirmar_no_dia', c.confirmar_no_dia, 'confirmar_ate', to_char(c.confirmar_ate, 'HH24:MI'),
    'aberta_em', case when noite_de(c.aberta_em) = dia_da_fila() then c.aberta_em end,
    'fecha_em', case when noite_de(c.fecha_em) = dia_da_fila() then c.fecha_em end,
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
                  'descricao', p.descricao, 'pessoas', p.pessoas, 'valor', p.valor, 'aceito', p.aceito,
                  'folga', exists (select 1 from noites n where n.dia = p.dia and n.situacao = 'folga'),
                  'frente', (select coalesce(sum(o.pessoas), 0) from presencas o where o.dia = p.dia and o.status = 'confirmado' and (o.ordem, o.id) < (p.ordem, p.id))) order by p.dia)
                from presencas p where p.cliente_id = auth.uid() and p.dia > dia_da_fila() and p.status in ('confirmado','recusado')), '[]'::json)
  ) from c
$$;

create or replace function public.avisos_da_fila() returns trigger
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila(); cadeira int; r record; msgs jsonb := '[]'; avisa boolean;
begin
  if not (select ligado from avisos_config where id = 1) then return null; end if;
  select sum(pessoas) into cadeira from presencas where dia = hoje and status = 'confirmado' and chamado_em is not null;
  delete from avisos_fila a using presencas p where p.id = a.presenca_id and (p.dia <> hoje or p.status <> 'confirmado');
  for r in
    with f as (   -- a mesma fila que o cliente vê em fila_agora()
      select p.id, p.cliente_id, p.criado_em, coalesce(sum(p.pessoas) over (order by p.ordem, p.id rows between unbounded preceding and 1 preceding), 0) as antes
      from presencas p, fila_config c where c.id = 1 and p.dia = hoje and p.status = 'confirmado' and p.chamado_em is null
        and (p.aceito or not c.confirmar_no_dia or not fila_prazo())
    ), v as (
      select id, cliente_id, criado_em, case when antes = 0 then 0 else antes + coalesce(cadeira, 0) end::int as ponto from f
      union all
      select id, cliente_id, criado_em, -1 from presencas where dia = hoje and status = 'confirmado' and chamado_em is not null
    )
    select v.*, a.ponto as era, a.menor from v left join avisos_fila a on a.presenca_id = v.id
  loop
    if r.era = r.ponto then continue; end if;
    avisa := case
      when r.era is null then r.ponto = -1 or (r.ponto = 0 and cadeira is not null and r.criado_em < now() - interval '2 minutes')
      when r.ponto <= 0 then r.ponto < r.era
      else r.ponto < r.menor end;   -- não repete um número que a pessoa já recebeu
    insert into avisos_fila as a (presenca_id, ponto, menor) values (r.id, r.ponto, r.ponto)
      on conflict (presenca_id) do update set ponto = excluded.ponto, menor = least(a.menor, excluded.menor);
    if avisa and r.cliente_id is not null then
      msgs := msgs || jsonb_build_object('cliente', r.cliente_id, 'forte', r.ponto <= 0,
        'titulo', case r.ponto when -1 then 'É a sua vez!' when 0 then 'Você é o próximo!'
          when 1 then 'Falta 1 pessoa na sua frente' else 'Faltam ' || r.ponto || ' pessoas na sua frente' end,
        'texto', case when r.ponto = -1 then 'Pode sentar na cadeira.'
          when r.ponto = 0 and cadeira is null and not fila_comecou() and noite_de((select aberta_em from fila_config where id = 1)) is distinct from hoje then 'O atendimento começa às 20h.'
          when r.ponto = 0 then 'Pode vir chegando.'
          else 'A fila andou. Toque para ver a espera.' end);
    end if;
  end loop;
  if msgs <> '[]' then perform avisos_enviar(msgs); end if;
  return null;
exception when others then
  raise warning 'avisos da fila: %', sqlerrm;   -- aviso com problema nunca trava a fila
  return null;
end $$;

notify pgrst, 'reload schema';
