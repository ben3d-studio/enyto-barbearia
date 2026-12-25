-- ===== Mais 1 pessoa na fila: o pai que leva o filho, por exemplo =====
-- Rode no Supabase > SQL Editor DEPOIS do horarios.sql e do fidelidade-carimbos.sql. Pode rodar mais de uma vez.
-- Se rodar o preferencia.sql ou o gestao.sql de novo, rode este outra vez.
-- O acompanhante tem o próprio lugar, logo depois de quem o levou, e conta no tempo de espera.
-- Ele é sempre avulso: não gasta o plano do assinante, e a visita fica no histórico de quem o levou, com o nome dele.

do $$ begin
  if to_regprocedure('public.barbearia_abrir(boolean)') is null or to_regprocedure('public.financas_mov()') is null then
    raise exception 'Rode primeiro o horarios.sql e o gestao.sql, e depois este arquivo.';
  end if;
end $$;

-- quem levou esta pessoa. A linha dela não tem cliente_id, só o nome
alter table public.presencas add column if not exists acompanha uuid references public.clientes on delete set null;
create index if not exists presencas_acompanha on public.presencas (acompanha, dia) where acompanha is not null;
-- vazio = o próprio cliente
alter table public.usos add column if not exists pessoa text;

-- põe quem está junto logo atrás de quem o levou
create or replace function public.fila_junto(p_cliente uuid, p_dia date) returns void
language plpgsql security definer set search_path = public as $$
declare pai presencas; depois double precision;
begin
  select * into pai from presencas where cliente_id = p_cliente and dia = p_dia and status = 'confirmado' and chamado_em is null;
  if not found then return; end if;
  select min(ordem) into depois from presencas
    where dia = p_dia and status = 'confirmado' and chamado_em is null and ordem > pai.ordem and acompanha is distinct from p_cliente;
  update presencas set fixo = pai.fixo, ordem = case when depois is null then pai.ordem + 1 else (pai.ordem + depois) / 2 end
    where acompanha = p_cliente and dia = p_dia and status = 'confirmado' and chamado_em is null;
end $$;
revoke execute on function public.fila_junto(uuid, date) from public, anon, authenticated;

-- entra com mais 1 pessoa. O cliente inclui a dele; o barbeiro, a de qualquer cliente (p_cliente)
create or replace function public.acompanhante_por(p_dia date, p_nome text, p_servico text, p_cliente uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare dono uuid := coalesce(p_cliente, auth.uid()); adm boolean := eh_admin(); pai presencas; hoje date := dia_da_fila();
  quem text := regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g');
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if dono <> auth.uid() and not adm then raise exception 'Só o barbeiro pode incluir para outro cliente'; end if;
  if length(quem) not between 2 and 40 then raise exception 'Escreva o nome de quem vai junto'; end if;
  if p_servico is null or p_servico not in ('corte','combo','barba') then raise exception 'Escolha o serviço de quem vai junto'; end if;
  perform 1 from fila_config where id = 1 for update;   -- toque duplo não inclui duas vezes
  select * into pai from presencas where cliente_id = dono and dia = p_dia and dia >= hoje and status = 'confirmado';
  if not found then raise exception 'Entre na fila primeiro'; end if;
  if pai.pessoas > 1 then raise exception 'O preço combinado já conta todas as pessoas'; end if;
  if not adm and (exists (select 1 from noites where dia = p_dia) or (p_dia = hoje and (fila_encerrou() or exists (select 1 from fila_config where fechada_dia = hoje)))) then
    raise exception 'A fila está fechada para novos'; end if;
  if exists (select 1 from presencas where acompanha = dono and dia = p_dia and status in ('confirmado','atendido')) then
    raise exception 'Já tem 1 pessoa junto nesta noite'; end if;
  delete from presencas where acompanha = dono and dia = p_dia;   -- tinha saído ou faltado: entra de novo
  insert into presencas (acompanha, nome, dia, servico, aceito, criado_em) values (dono, quem, p_dia, p_servico, pai.aceito, clock_timestamp());
  -- quem acabou de entrar fica junto. Incluído depois, entra no fim, para não passar quem já esperava; o barbeiro decide
  if adm or pai.criado_em > now() - interval '2 minutes' then perform fila_junto(dono, p_dia); end if;
end $$;

create or replace function public.acompanhante_tirar(p_dia date) returns void
language sql security definer set search_path = public as $$
  delete from presencas where acompanha = auth.uid() and dia = p_dia and dia >= dia_da_fila() and status = 'confirmado' and chamado_em is null
$$;

-- quem este cliente levou, de hoje em diante, com o lugar na fila
create or replace function public.meus_acompanhantes() returns json
language sql security definer set search_path = public stable as $$
  select coalesce(json_agg(json_build_object('dia', p.dia, 'nome', p.nome, 'servico', p.servico, 'status', p.status, 'chamado', p.chamado_em is not null,
      'lugar', case when p.status = 'confirmado' and p.chamado_em is null and (p.aceito or p.dia > dia_da_fila() or not c.confirmar_no_dia or not fila_prazo()) then
        (select count(*) + 1 from presencas o where o.dia = p.dia and o.status = 'confirmado' and o.chamado_em is null and (o.ordem, o.id) < (p.ordem, p.id)
          and (o.aceito or o.dia > dia_da_fila() or not c.confirmar_no_dia or not fila_prazo())) end) order by p.dia), '[]'::json)
    from presencas p, fila_config c where c.id = 1 and p.acompanha = auth.uid() and p.dia >= dia_da_fila() and p.status in ('confirmado','atendido')
$$;
revoke execute on function public.acompanhante_por(date, text, text, uuid), public.acompanhante_tirar(date), public.meus_acompanhantes() from public, anon;
grant execute on function public.acompanhante_por(date, text, text, uuid), public.acompanhante_tirar(date), public.meus_acompanhantes() to authenticated;

-- o que acontece com quem levou vale para quem está junto: confirmar, sair, faltar e voltar
create or replace function public.acompanhante_segue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from presencas where acompanha = old.cliente_id and dia = old.dia and status = 'confirmado' and chamado_em is null;
    return old;
  end if;
  if new.aceito and not old.aceito then
    update presencas set aceito = true, criado_em = case when new.criado_em is distinct from old.criado_em then clock_timestamp() else criado_em end
      where acompanha = new.cliente_id and dia = new.dia and status = 'confirmado' and chamado_em is null;
  end if;
  if new.status in ('faltou','recusado') and old.status = 'confirmado' then
    update presencas set status = new.status where acompanha = new.cliente_id and dia = new.dia and status = 'confirmado' and chamado_em is null;
  elsif new.status = 'confirmado' and old.status in ('faltou','recusado') and eh_admin() then
    update presencas set status = 'confirmado', aceito = true, chamado_em = null where acompanha = new.cliente_id and dia = new.dia and status = old.status;
  end if;
  return null;
end $$;
revoke execute on function public.acompanhante_segue() from public, anon, authenticated;
drop trigger if exists acompanhante_segue on public.presencas;
create trigger acompanhante_segue after update of status, aceito, criado_em on public.presencas
  for each row when (new.cliente_id is not null) execute function public.acompanhante_segue();
drop trigger if exists acompanhante_sai on public.presencas;
create trigger acompanhante_sai before delete on public.presencas
  for each row when (old.cliente_id is not null) execute function public.acompanhante_segue();

-- o barbeiro chamou o acompanhante: quem o levou recebe no celular
create or replace function public.acompanhante_vez() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select ligado from avisos_config where id = 1) then
    perform avisos_enviar(jsonb_build_array(jsonb_build_object('cliente', new.acompanha, 'forte', true,
      'titulo', 'É a vez de ' || split_part(new.nome, ' ', 1) || '!', 'texto', 'Pode sentar na cadeira.')));
  end if;
  return null;
exception when others then raise warning 'aviso do acompanhante: %', sqlerrm; return null;   -- aviso com problema nunca trava a fila
end $$;
revoke execute on function public.acompanhante_vez() from public, anon, authenticated;
drop trigger if exists acompanhante_vez on public.presencas;
create trigger acompanhante_vez after update of chamado_em on public.presencas
  for each row when (new.acompanha is not null and new.status = 'confirmado' and old.chamado_em is null and new.chamado_em is not null)
  execute function public.acompanhante_vez();

-- as funções abaixo são as mesmas de antes, agora levando junto quem veio com o cliente
create or replace function public.fila_preferir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare eu presencas; antes double precision; depois double precision;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode dar preferência'; end if;
  perform 1 from fila_config where id = 1 for update;
  select * into eu from presencas where id = p_id and status = 'confirmado' and chamado_em is null;
  if not found then return; end if;
  if not eh_club(eu.cliente_id) then raise exception 'A preferência é só para assinante com o plano em dia'; end if;
  select max(ordem) into antes from presencas
    where dia = eu.dia and status = 'confirmado' and chamado_em is null and fixo and ordem < eu.ordem;
  select min(ordem) into depois from presencas
    where dia = eu.dia and status = 'confirmado' and chamado_em is null and ordem < eu.ordem and (antes is null or ordem > antes);
  update presencas set fixo = true, ordem = case
    when depois is null then eu.ordem          -- já está logo depois de quem tem lugar dado
    when antes is null then depois - 1
    else (antes + depois) / 2 end
    where id = eu.id;
  perform fila_junto(eu.cliente_id, eu.dia);
end $$;

-- quem está junto sobe e desce junto. Entre os dois, um toque só troca a ordem deles
create or replace function public.fila_subir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare eu presencas; outro presencas; meu uuid; dele uuid;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode mudar a ordem'; end if;
  perform 1 from fila_config where id = 1 for update;
  select * into eu from presencas where id = p_id and status = 'confirmado' and chamado_em is null;
  if not found then return; end if;
  meu := coalesce(eu.cliente_id, eu.acompanha);
  select * into outro from presencas where dia = eu.dia and status = 'confirmado' and chamado_em is null
    and (ordem, id) < (eu.ordem, eu.id) order by ordem desc, id desc limit 1;
  if not found then return; end if;
  dele := coalesce(outro.cliente_id, outro.acompanha);
  if meu = dele then
    update presencas set ordem = eu.ordem where id = outro.id;
    update presencas set ordem = outro.ordem where id = eu.id;
    return;
  end if;
  with g as (   -- os dois grupos trocam de lugar, cada um na ordem em que já estava
    select id, ordem, id = eu.id or coalesce(cliente_id, acompanha) = meu as sobe from presencas
      where dia = eu.dia and status = 'confirmado' and chamado_em is null
        and (id in (eu.id, outro.id) or coalesce(cliente_id, acompanha) in (meu, dele))
  ), vagas as (select ordem, row_number() over (order by ordem, id) as n from g),
  novos as (select id, sobe, row_number() over (order by coalesce(sobe, false) desc, ordem, id) as n from g)
  update presencas p set ordem = v.ordem, fixo = p.fixo or (coalesce(o.sobe, false) and outro.fixo)
    from novos o join vagas v using (n) where p.id = o.id;
end $$;

-- a visita do acompanhante já entra como visita de quem o levou, então a linha da fila não conta de novo
create or replace function public.financas_mov() returns table (dia date, tipo text, categoria text, descricao text, valor numeric, origem text, ref bigint)
language sql security definer set search_path = public stable as $$
  select ((u.data at time zone 'America/Recife') - interval '4 hours')::date, 'entrada', 'Serviços avulsos',
         c.nome || coalesce(' (' || u.pessoa || ')', '') || ': ' || regexp_replace(u.servico, ' \(R\$ [\d.,]+\)$', ''), u.valor, 'visita', u.id
    from usos u join clientes c on c.id = u.cliente_id where u.tipo = 'avulso' and u.valor > 0
  union all
  select p.dia, 'entrada', 'Serviços avulsos', coalesce(p.nome, 'Sem cadastro') || ': ' || coalesce(p.descricao, case p.servico when 'combo' then 'Corte + barba' when 'barba' then 'Barba' else 'Corte' end),
         coalesce(p.valor, case p.servico when 'combo' then 50 when 'barba' then 25 else 40 end), 'fila', p.id
    from presencas p where p.cliente_id is null and p.acompanha is null and p.status = 'atendido'
  union all
  select coalesce(g.pago_em, ((g.criado_em at time zone 'America/Recife') - interval '4 hours')::date), 'entrada',
         case when g.plano then 'Mensalidades' else 'Serviços avulsos' end,
         c.nome || case when g.plano then ': mensalidade' else ': pagou adiantado pelo site' end, g.valor, 'pagamento', g.id
    from (select x.*, x.tipo like 'plano%' as plano,
            row_number() over (partition by x.cliente_id, x.tipo like 'plano%' order by coalesce(x.pago_em, x.criado_em::date) desc, x.id desc) as n,
            count(*) over (partition by x.cliente_id, x.tipo like 'plano%') as pagos
          from pagamentos x where x.status = 'pago') g
    join clientes c on c.id = g.cliente_id
    where g.plano or g.n <= g.pagos - (select count(*) from usos u where u.cliente_id = g.cliente_id and u.tipo = 'avulso')
  union all
  select m.dia, case m.tipo when 'compra' then 'saida' else 'entrada' end,
         case m.tipo when 'compra' then 'Compra de produtos' when 'venda' then 'Venda de produtos' else 'Procedimentos' end,
         coalesce(d.nome, q.nome) || case when m.tipo = 'compra' or abs(m.quantidade) > 1 then ' (' || to_char(abs(m.quantidade), 'FM999990.##') || ')' else '' end || coalesce(': ' || c.nome, ''),
         m.valor, 'estoque', m.id
    from estoque_mov m left join produtos d on d.id = m.produto_id left join procedimentos q on q.id = m.procedimento_id left join clientes c on c.id = m.cliente_id
    where m.valor > 0
  union all
  select l.dia, l.tipo, l.categoria, l.descricao, l.valor, 'mao', l.id from lancamentos l
$$;
revoke execute on function public.financas_mov() from public, anon, authenticated;

notify pgrst, 'reload schema';
