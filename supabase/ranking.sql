-- ===== Quem mais gastou e mais veio no ano (só o barbeiro vê) =====
-- Rode no Supabase > SQL Editor DEPOIS do gestao.sql. Só acrescenta uma consulta: não muda nenhum dado e pode rodar mais de uma vez.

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

notify pgrst, 'reload schema';
