-- ===== Cartão fidelidade por valor =====
-- Rode no Supabase > SQL Editor DEPOIS de todos os outros. Se rodar o fidelidade.sql de novo, rode este também, por último.
-- Não apaga nada e pode rodar mais de uma vez. O cartão continua ligado ou desligado, como estava.
-- Cada serviço avulso pago soma o valor dele. O cliente troca por barba ou por corte, e o que sobrar continua no cartão.

do $$ begin
  if to_regclass('public.carimbos') is null or to_regprocedure('public.valor_do_uso(text, text)') is null then
    raise exception 'Rode primeiro o fidelidade.sql, o ficha.sql e o barba.sql, e depois este arquivo.';
  end if;
  if public.valor_do_uso('avulso', 'Barba') is null then raise exception 'Rode primeiro o barba.sql, e depois este arquivo.'; end if;
end $$;

-- quanto o cliente precisa juntar para cada prêmio (muda no painel). As colunas meta e premio não são mais usadas.
alter table public.fidelidade_config
  add column if not exists premio_barba int not null default 140 check (premio_barba between 25 and 2000),
  add column if not exists premio_corte int not null default 200 check (premio_corte between 40 and 2000);
grant update (premio_barba, premio_corte) on public.fidelidade_config to authenticated;

-- quanto cada prêmio gastou, e de qual visita
create table if not exists public.carimbo_gastos (
  premio_id bigint not null references public.usos on delete cascade,
  carimbo_id bigint not null references public.carimbos on delete cascade,
  valor numeric(8,2) not null check (valor > 0),
  primary key (premio_id, carimbo_id)
);
create index if not exists carimbo_gastos_carimbo on public.carimbo_gastos (carimbo_id);
alter table public.carimbo_gastos enable row level security;
drop policy if exists "admin ve os gastos" on public.carimbo_gastos;
create policy "admin ve os gastos" on public.carimbo_gastos for select to authenticated using (public.eh_admin());
revoke all on public.carimbo_gastos from anon, authenticated;
grant select on public.carimbo_gastos to authenticated;

-- cada linha de carimbos passa a guardar quanto valeu e quanto ainda não foi gasto.
-- Carimbo que já existia vale o que a pessoa pagou, e nunca menos que a parte dele no cartão antigo (5 carimbos = 1 corte).
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'carimbos' and column_name = 'saldo') then return; end if;
  alter table public.carimbos add column valor numeric(8,2) not null default 40, add column saldo numeric(8,2) not null default 0;
  update public.carimbos k set valor = greatest(coalesce((select u.valor from public.usos u where u.id = k.uso_id), 0), ceil(c.premio_corte::numeric / c.meta))
    from public.fidelidade_config c where c.id = 1;
  update public.carimbos set saldo = valor where premio_id is null;
  insert into public.carimbo_gastos (premio_id, carimbo_id, valor) select premio_id, id, valor from public.carimbos where premio_id is not null;
  alter table public.carimbos add constraint carimbos_valor check (valor > 0 and valor <= 2000), add constraint carimbos_saldo check (saldo between 0 and valor);
end $$;
create index if not exists carimbos_saldo_idx on public.carimbos (cliente_id, dia) where saldo > 0;

create or replace function public.carimbo_novo() returns trigger
language plpgsql set search_path = public as $$
begin new.saldo := new.valor; return new; end $$;
drop trigger if exists carimbo_novo on public.carimbos;
create trigger carimbo_novo before insert on public.carimbos for each row execute function public.carimbo_novo();

-- o barbeiro pode somar uma visita antiga, e tirar o que somou se ainda não foi gasto
grant insert (cliente_id, valor) on public.carimbos to authenticated;
drop policy if exists "admin tira carimbo extra" on public.carimbos;
create policy "admin tira carimbo extra" on public.carimbos
  for delete to authenticated using (public.eh_admin() and uso_id is null and saldo = valor);

-- desfazer o prêmio devolve o valor
create or replace function public.carimbo_devolve() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update carimbos set saldo = saldo + old.valor where id = old.carimbo_id;
  return null;
end $$;
revoke execute on function public.carimbo_devolve() from public, anon, authenticated;
drop trigger if exists carimbo_devolve on public.carimbo_gastos;
create trigger carimbo_devolve after delete on public.carimbo_gastos for each row execute function public.carimbo_devolve();

-- avulso pago soma sozinho; prêmio gasta primeiro o que vence antes.
-- Desfazer a visita tira o valor do cartão.
create or replace function public.fidelidade_uso() returns trigger
language plpgsql security definer set search_path = public as $$
declare c fidelidade_config; falta numeric; gasta numeric; r record;
begin
  if new.tipo = 'plano' then return null; end if;
  select * into c from fidelidade_config where id = 1;
  if new.tipo = 'avulso' then
    if c.ligado and new.valor > 0 and not eh_club(new.cliente_id) then
      insert into carimbos (cliente_id, uso_id, dia, valor)
      values (new.cliente_id, new.id, ((new.data at time zone 'America/Recife') - interval '4 hours')::date, new.valor);
    end if;
    return null;
  end if;
  if not c.ligado then raise exception 'O cartão fidelidade está desligado'; end if;
  if not extract(isodow from dia_da_fila())::int = any (c.dias) then raise exception 'Hoje não é dia de usar o prêmio'; end if;
  falta := case new.servico when 'Barba grátis' then c.premio_barba when 'Corte grátis' then c.premio_corte end;
  if falta is null then raise exception 'Prêmio desconhecido: %. Atualize a página', new.servico; end if;
  perform 1 from clientes where id = new.cliente_id for update;   -- toque duplo não gasta duas vezes
  for r in select id, saldo from carimbos where cliente_id = new.cliente_id and saldo > 0
      and dia >= dia_da_fila() - c.validade_dias order by dia, id for update loop
    gasta := least(r.saldo, falta);
    insert into carimbo_gastos (premio_id, carimbo_id, valor) values (new.id, r.id, gasta);
    update carimbos set saldo = saldo - gasta where id = r.id;
    falta := falta - gasta;
    exit when falta = 0;
  end loop;
  if falta > 0 then raise exception 'Ainda faltam R$ % no cartão para este prêmio', replace(regexp_replace(falta::numeric(8,2)::text, '\.00$', ''), '.', ','); end if;
  return null;
end $$;
revoke execute on function public.fidelidade_uso() from public, anon, authenticated;
drop trigger if exists fidelidade_uso on public.usos;
create trigger fidelidade_uso after insert on public.usos
  for each row execute function public.fidelidade_uso();

-- o barbeiro soma ou retira um valor à mão. Retirar começa pelo que entrou por último
create or replace function public.cartao_ajustar(p_cliente uuid, p_valor numeric) returns void
language plpgsql security definer set search_path = public as $$
declare falta numeric := -round(p_valor, 2); tira numeric; r record;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode mexer no cartão'; end if;
  if falta is null or falta = 0 or abs(falta) > 2000 then raise exception 'Confira o valor'; end if;
  perform 1 from clientes where id = p_cliente for update;
  if not found then raise exception 'Este cadastro não existe mais'; end if;
  if falta < 0 then insert into carimbos (cliente_id, valor) values (p_cliente, -falta); return; end if;
  for r in select k.id, k.saldo, k.uso_id is null and k.saldo = k.valor as solto from carimbos k where k.cliente_id = p_cliente and k.saldo > 0
      and k.dia >= dia_da_fila() - (select validade_dias from fidelidade_config where id = 1) order by k.dia desc, k.id desc for update loop
    tira := least(r.saldo, falta);
    if r.solto and tira = r.saldo then delete from carimbos where id = r.id;
    else update carimbos set saldo = saldo - tira where id = r.id; end if;
    falta := falta - tira;
    exit when falta = 0;
  end loop;
  if falta > 0 then raise exception 'O cartão não tem esse valor para retirar'; end if;
end $$;
revoke execute on function public.cartao_ajustar(uuid, numeric) from public, anon;
grant execute on function public.cartao_ajustar(uuid, numeric) to authenticated;

notify pgrst, 'reload schema';
