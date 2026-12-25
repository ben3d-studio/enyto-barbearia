-- ===== Clientes do ano e clientes sumidos (só o barbeiro vê) =====
-- Rode no Supabase > SQL Editor DEPOIS do gestao.sql. Não muda nenhum dado que já existe e pode rodar mais de uma vez.

do $$ begin
  if to_regprocedure('public.financas_mov()') is null then
    raise exception 'Rode primeiro o gestao.sql e depois este arquivo.';
  end if;
end $$;

-- Gasto = as mesmas entradas da aba Finanças, ligadas ao cliente, então os números batem.
-- Visita = cada noite em que ele foi atendido (avulso, plano ou prêmio) ou fez um procedimento. Duas coisas na mesma noite contam uma.
create or replace function public.ranking_clientes(p_ano int) returns json
language plpgsql security definer set search_path = public stable as $$
declare r json; de date; ate date;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode ver o ranking'; end if;
  if p_ano is null or p_ano not between 2015 and 2200 then raise exception 'Confira o ano'; end if;
  de := make_date(p_ano, 1, 1); ate := make_date(p_ano, 12, 31);
  with mov as materialized (
    select m.*, coalesce(u.cliente_id, g.cliente_id, e.cliente_id) as cliente from financas_mov() m
      left join usos u on m.origem = 'visita' and u.id = m.ref
      left join pagamentos g on m.origem = 'pagamento' and g.id = m.ref
      left join estoque_mov e on m.origem = 'estoque' and e.id = m.ref
    where m.tipo = 'entrada' and m.origem <> 'mao'
  ), gasto as (
    select cliente, sum(valor) as total,
      sum(valor) filter (where categoria = 'Mensalidades') as mensalidades,
      sum(valor) filter (where origem = 'estoque') as compras
    from mov where dia between de and ate and cliente is not null group by cliente
  ), noites as (
    select cliente_id, ((data at time zone 'America/Recife') - interval '4 hours')::date as dia from usos
    union
    select cliente_id, dia from estoque_mov where tipo = 'procedimento' and cliente_id is not null
  ), vindas as (
    select cliente_id, count(*) as visitas, max(dia) as ultima from noites where dia between de and ate group by cliente_id
  )
  select json_build_object(
    'lista', coalesce((select json_agg(json_build_object('id', c.id, 'gasto', coalesce(k.total, 0), 'mensalidades', coalesce(k.mensalidades, 0),
        'compras', coalesce(k.compras, 0), 'visitas', coalesce(v.visitas, 0), 'ultima', v.ultima))
      from clientes c left join gasto k on k.cliente = c.id left join vindas v on v.cliente_id = c.id
      where not c.admin and (k.total > 0 or v.visitas > 0)), '[]'::json),
    'sem_nome', (select coalesce(sum(valor), 0) from mov where dia between de and ate and cliente is null),
    'primeiro', coalesce((select extract(year from least((select min(dia) from mov), (select min(dia) from noites)))::int), p_ano)
  ) into r;
  return r;
end $$;
revoke execute on function public.ranking_clientes(int) from public, anon;
grant execute on function public.ranking_clientes(int) to authenticated;

-- ----- quem sumiu e quem já foi chamado de volta -----
-- Uma linha por cliente e por dia em que o barbeiro chamou. Ninguém lê a tabela direto: só pelas funções abaixo.
create table if not exists public.chamados (
  cliente_id uuid not null references public.clientes on delete cascade,
  dia date not null default public.dia_da_fila(),
  primary key (cliente_id, dia)
);
alter table public.chamados enable row level security;
revoke all on public.chamados from anon, authenticated;

-- Todo cadastro que não está desativado, com a última noite em que veio. A tela decide quem está sumido.
create or replace function public.clientes_sumidos() returns json
language plpgsql security definer set search_path = public stable as $$
declare r json;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode ver esta lista'; end if;
  with noites as (
    select cliente_id, ((data at time zone 'America/Recife') - interval '4 hours')::date as dia from usos
    union
    select cliente_id, dia from estoque_mov where tipo = 'procedimento' and cliente_id is not null
  ), vindas as (
    select cliente_id, count(*) as visitas, max(dia) as ultima from noites group by cliente_id
  ), chamadas as (
    select cliente_id, count(*) as vezes, max(dia) as ultima from chamados group by cliente_id
  ), marcadas as (
    select cliente_id, min(dia) as dia from presencas where status = 'confirmado' and dia >= dia_da_fila() group by cliente_id
  )
  select coalesce(json_agg(json_build_object('id', c.id, 'visitas', coalesce(v.visitas, 0), 'ultima', v.ultima,
      'cadastro', (c.criado_em at time zone 'America/Recife')::date, 'marcado', m.dia, 'chamado', h.ultima, 'chamadas', coalesce(h.vezes, 0))), '[]'::json)
    into r
    from clientes c left join vindas v on v.cliente_id = c.id left join chamadas h on h.cliente_id = c.id left join marcadas m on m.cliente_id = c.id
    where not c.admin and c.desativado_em is null;
  return r;
end $$;

-- true = chamei hoje. false = desfaz a última chamada.
create or replace function public.marcar_chamado(p_cliente uuid, p_chamou boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode marcar quem chamou'; end if;
  if p_chamou then
    insert into chamados (cliente_id) values (p_cliente) on conflict do nothing;
  else
    delete from chamados where cliente_id = p_cliente and dia = (select max(dia) from chamados where cliente_id = p_cliente);
  end if;
end $$;
revoke execute on function public.clientes_sumidos(), public.marcar_chamado(uuid, boolean) from public, anon;
grant execute on function public.clientes_sumidos(), public.marcar_chamado(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
