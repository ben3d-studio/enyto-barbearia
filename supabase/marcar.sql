-- ===== O barbeiro põe o cliente na fila de outra noite =====
-- Rode no Supabase > SQL Editor DEPOIS do datas.sql e do barba.sql. Pode rodar mais de uma vez. Se rodar um deles de novo, rode este outra vez.

do $$ begin
  if to_regprocedure('public.reservar_noite(date, text)') is null or public.valor_do_uso('avulso', 'Barba') is null then
    raise exception 'Rode primeiro o datas.sql e o barba.sql, e depois este arquivo.';
  end if;
end $$;

-- p_servico: corte, combo, barba ou combinado (o valor vem do banco).
-- O barbeiro pode passar da antecedência, pôr em noite lotada e marcar mais de uma noite para o mesmo cliente.
-- aceito = true: quem o barbeiro põe já entra confirmado e não precisa abrir o site no dia.
create or replace function public.marcar_noite(p_cliente uuid, p_dia date, p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila(); k combinados;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode pôr um cliente na fila'; end if;
  if p_servico is null or p_servico not in ('corte','combo','barba','combinado') then raise exception 'Escolha o serviço'; end if;
  if p_dia is null or p_dia <= hoje then raise exception 'Escolha uma data depois de hoje'; end if;
  if p_dia > hoje + 60 then raise exception 'Dá para marcar com até 60 dias de antecedência'; end if;
  if extract(isodow from p_dia) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  perform 1 from clientes where id = p_cliente;
  if not found then raise exception 'Este cadastro não existe mais'; end if;
  perform 1 from fila_config where id = 1 for update;   -- toque duplo não marca duas vezes
  if exists (select 1 from noites where dia = p_dia and situacao = 'folga') then raise exception 'Você não atende nessa noite. Abra a data primeiro'; end if;
  if exists (select 1 from presencas where cliente_id = p_cliente and dia = p_dia and status = 'confirmado') then raise exception 'Este cliente já está na lista dessa noite'; end if;
  if p_servico = 'combinado' then
    select * into k from combinados where cliente_id = p_cliente;
    if not found then raise exception 'Este combinado não existe mais. Atualize a página.'; end if;
  end if;
  delete from presencas where cliente_id = p_cliente and dia = p_dia;   -- tinha sido tirado desta noite: entra de novo, no fim
  insert into presencas (cliente_id, dia, servico, aceito, criado_em, descricao, pessoas, valor, minutos)
  values (p_cliente, p_dia, coalesce(k.servico, p_servico), true, clock_timestamp(), k.descricao, coalesce(k.pessoas, 1), k.valor, k.minutos);
end $$;
revoke execute on function public.marcar_noite(uuid, date, text) from public, anon;
grant execute on function public.marcar_noite(uuid, date, text) to authenticated;

-- o mesmo de datas.sql; cada reserva passa a dizer se já está confirmada (aceito)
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
                  'descricao', p.descricao, 'pessoas', p.pessoas, 'valor', p.valor, 'aceito', p.aceito,
                  'folga', exists (select 1 from noites n where n.dia = p.dia and n.situacao = 'folga'),
                  'frente', (select coalesce(sum(o.pessoas), 0) from presencas o where o.dia = p.dia and o.status = 'confirmado' and (o.ordem, o.id) < (p.ordem, p.id))) order by p.dia)
                from presencas p where p.cliente_id = auth.uid() and p.dia > dia_da_fila() and p.status in ('confirmado','recusado')), '[]'::json)
  ) from c
$$;

notify pgrst, 'reload schema';
