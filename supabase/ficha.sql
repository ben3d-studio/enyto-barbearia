-- ===== Ficha do cliente: valor de cada visita, desativar e excluir cadastro =====
-- Rode no Supabase > SQL Editor DEPOIS de fila.sql, clientes.sql, fidelidade.sql, assinatura.sql e datas.sql.
-- Não apaga nada ao rodar e pode rodar mais de uma vez.

do $$ begin
  if to_regclass('public.pagamentos') is null or to_regclass('public.carimbos') is null then
    raise exception 'Rode primeiro o clientes.sql e o fidelidade.sql, e depois este arquivo.';
  end if;
end $$;

-- ----- quanto cada visita rendeu -----
-- Avulso vale o preço do dia; uso do plano e prêmio valem 0 (a mensalidade conta em pagamentos).
-- Fica guardado: se o preço mudar, o passado não muda.
alter table public.usos add column if not exists valor numeric(8,2);

create or replace function public.valor_do_uso(p_tipo text, p_servico text) returns numeric
language sql immutable set search_path = public as $$
  select case
    when p_tipo <> 'avulso' then 0
    when p_servico ~ '\(R\$ [\d.]+(,\d{1,2})?\)$'   -- preço combinado: "Corte dos gêmeos (R$ 60)"
      then replace(replace(substring(p_servico from '\(R\$ ([\d.]+(?:,\d{1,2})?)\)$'), '.', ''), ',', '.')::numeric
    when p_servico = 'Corte' then 40
    when p_servico = 'Corte + barba' then 50
  end
$$;
create or replace function public.uso_valor() returns trigger
language plpgsql set search_path = public as $$
begin
  new.valor := coalesce(new.valor, valor_do_uso(new.tipo, new.servico));
  return new;
end $$;
drop trigger if exists uso_valor on public.usos;
create trigger uso_valor before insert on public.usos for each row execute function public.uso_valor();
update public.usos set valor = public.valor_do_uso(tipo, servico) where valor is null;

-- ----- desativar: some das listas do painel e não entra na fila; o histórico fica -----
alter table public.clientes add column if not exists desativado_em timestamptz;

create or replace function public.desativar_cliente(p_cliente uuid, p_desativar boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c clientes;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode desativar cadastro'; end if;
  select * into c from clientes where id = p_cliente for update;
  if not found then raise exception 'Este cadastro não existe mais'; end if;
  if c.admin or c.id = auth.uid() then raise exception 'O cadastro do barbeiro não pode ser desativado'; end if;
  if p_desativar and c.ativo and c.plano is not null then raise exception 'Este cliente tem assinatura ativa. Pause o plano primeiro'; end if;
  update clientes set desativado_em = case when p_desativar then coalesce(desativado_em, now()) end where id = p_cliente;
  if p_desativar then
    delete from presencas where cliente_id = p_cliente and dia >= dia_da_fila() and status = 'confirmado' and chamado_em is null;
  end if;
end $$;

create or replace function public.barra_desativado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'confirmado' and exists (select 1 from clientes where id = new.cliente_id and desativado_em is not null) then
    raise exception 'Este cadastro está desativado. Fale com o barbeiro';
  end if;
  return new;
end $$;
drop trigger if exists barra_desativado on public.presencas;
create trigger barra_desativado before insert or update of status, criado_em on public.presencas
  for each row execute function public.barra_desativado();

-- ----- excluir: só cadastro sem visita, pagamento ou plano. Apaga também o login. Não tem volta -----
create or replace function public.excluir_cliente(p_cliente uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c clientes;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode excluir cadastro'; end if;
  select * into c from clientes where id = p_cliente for update;
  if not found then raise exception 'Este cadastro não existe mais'; end if;
  if c.admin or c.id = auth.uid() then raise exception 'O cadastro do barbeiro não pode ser excluído'; end if;
  if (c.ativo and c.plano is not null)
     or exists (select 1 from usos where cliente_id = p_cliente)
     or exists (select 1 from presencas where cliente_id = p_cliente and (status = 'atendido' or (status = 'confirmado' and chamado_em is not null)))
     or exists (select 1 from pagamentos where cliente_id = p_cliente and status = 'pago') then
    raise exception 'Este cliente tem visita, pagamento ou plano. Desative em vez de excluir';
  end if;
  delete from auth.users where id = p_cliente;   -- leva junto a ficha e o que estiver ligado a ela
end $$;

revoke execute on function public.valor_do_uso(text, text), public.uso_valor(), public.barra_desativado(),
  public.desativar_cliente(uuid, boolean), public.excluir_cliente(uuid) from public, anon;
grant execute on function public.valor_do_uso(text, text), public.desativar_cliente(uuid, boolean), public.excluir_cliente(uuid) to authenticated;

notify pgrst, 'reload schema';
