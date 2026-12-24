-- ===== Cartão fidelidade por carimbos: paga 5, ganha 1 corte =====
-- Rode no Supabase > SQL Editor DEPOIS de todos os outros. Se rodar o fidelidade.sql de novo, rode este também, por último.
-- Pode rodar mais de uma vez. Na primeira, troca o que cada cliente juntou em R$ por carimbos e LIGA o cartão.

do $$ begin
  if to_regclass('public.carimbos') is null or to_regprocedure('public.valor_do_uso(text, text)') is null then
    raise exception 'Rode primeiro o fidelidade.sql, o ficha.sql e o barba.sql, e depois este arquivo.';
  end if;
end $$;

-- quanto foi pago em cada carimbo: fica guardado para uma futura meta em dinheiro da barba
alter table public.carimbos add column if not exists valor numeric(8,2) not null default 40;
-- preço combinado para 2 pessoas dá 2 carimbos na mesma visita
alter table public.carimbos drop constraint if exists carimbos_uso_id_key;
create index if not exists carimbos_uso on public.carimbos (uso_id);
drop trigger if exists carimbo_novo on public.carimbos;
drop function if exists public.carimbo_novo();
drop function if exists public.cartao_ajustar(uuid, numeric);

-- de R$ para carimbos, uma vez só. R$ 200 era 1 corte e 5 carimbos são 1 corte: cada R$ 40 vale 1 carimbo, com arredondamento.
-- Ninguém fica com menos carimbos do que visitas pagas. O saldo antigo continua guardado em saldo_antigo.
do $$
declare c fidelidade_config; parte numeric; r record; alvo int;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'carimbos' and column_name = 'saldo') then return; end if;
  select * into c from fidelidade_config where id = 1;
  parte := c.premio_corte::numeric / c.meta;
  -- o que já tinha virado prêmio fica preso ao prêmio; o que foi retirado à mão sai
  update carimbos k set premio_id = (select max(g.premio_id) from carimbo_gastos g where g.carimbo_id = k.id) where k.saldo = 0 and k.premio_id is null;
  delete from carimbos where saldo = 0 and premio_id is null;
  update carimbos set premio_id = null where saldo > 0;
  for r in select cliente_id, sum(saldo) as total, count(*)::int as tem, count(uso_id)::int as visitas, max(dia) as dia
      from carimbos where saldo > 0 and dia >= dia_da_fila() - c.validade_dias group by cliente_id loop
    alvo := greatest(r.visitas, round(r.total / parte)::int, 1);
    insert into carimbos (cliente_id, dia, valor) select r.cliente_id, r.dia, parte from generate_series(1, alvo - r.tem);
    delete from carimbos where id in (select id from carimbos where cliente_id = r.cliente_id and saldo > 0 and uso_id is null
      and dia >= dia_da_fila() - c.validade_dias order by dia, id limit greatest(0, r.tem - alvo));
  end loop;
  drop trigger if exists carimbo_devolve on carimbo_gastos;
  drop function if exists carimbo_devolve();
  drop policy if exists "admin tira carimbo extra" on carimbos;   -- a regra antiga olhava o saldo
  alter table carimbos rename column saldo to saldo_antigo;
  update fidelidade_config set ligado = true where id = 1;
end $$;

-- cada avulso pago dá 1 carimbo por pessoa atendida. Só barba não dá carimbo.
-- O prêmio gasta os carimbos mais antigos. Desfazer a visita tira o carimbo; desfazer o prêmio devolve os carimbos.
create or replace function public.fidelidade_uso() returns trigger
language plpgsql security definer set search_path = public as $$
declare c fidelidade_config; k combinados; gastos int; n int;
begin
  if new.tipo = 'plano' then return null; end if;
  select * into c from fidelidade_config where id = 1;
  if new.tipo = 'avulso' then
    if not c.ligado or coalesce(new.valor, 0) <= 0 or eh_club(new.cliente_id) then return null; end if;
    select * into k from combinados where cliente_id = new.cliente_id and starts_with(new.servico, descricao || ' (R$ ');
    if k.servico = 'barba' or new.servico ~ '^Barba( com voucher| \(R\$|$)' then return null; end if;
    n := coalesce(k.pessoas, 1);
    insert into carimbos (cliente_id, uso_id, dia, valor)
    select new.cliente_id, new.id, ((new.data at time zone 'America/Recife') - interval '4 hours')::date, greatest(round(new.valor / n, 2), 0.01)
      from generate_series(1, n);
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

-- à mão: pôr 1 carimbo é inserir a linha; tirar 1 leva o mais novo que ainda não foi gasto
revoke insert, update, delete on public.carimbos from authenticated;
grant insert (cliente_id) on public.carimbos to authenticated;
drop policy if exists "admin tira carimbo extra" on public.carimbos;
create or replace function public.carimbo_tirar(p_cliente uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode mexer no cartão'; end if;
  perform 1 from clientes where id = p_cliente for update;
  delete from carimbos where id = (select id from carimbos where cliente_id = p_cliente and premio_id is null
    and dia >= dia_da_fila() - (select validade_dias from fidelidade_config where id = 1) order by dia desc, id desc limit 1);
  if not found then raise exception 'O cartão não tem carimbo para tirar'; end if;
end $$;
revoke execute on function public.carimbo_tirar(uuid) from public, anon;
grant execute on function public.carimbo_tirar(uuid) to authenticated;

notify pgrst, 'reload schema';

-- resposta que aparece embaixo quando dá certo
select 'Tudo certo' as resultado, case when ligado then 'ligado' else 'desligado' end as cartao, 'paga ' || meta || ', ganha: ' || premio as regra,
  (select count(distinct cliente_id) from public.carimbos where premio_id is null and dia >= public.dia_da_fila() - validade_dias) as clientes_com_carimbo
from public.fidelidade_config where id = 1;
