-- ===== Como o cliente pagou a visita: no site ou pessoalmente =====
-- Rode no Supabase > SQL Editor DEPOIS do ficha.sql. Não apaga nada e pode rodar mais de uma vez.
-- Aqui fica só o aviso do cliente e a conferência do barbeiro. O valor em Finanças continua saindo da visita (usos.valor), uma vez só.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'usos' and column_name = 'valor') then
    raise exception 'Rode primeiro o ficha.sql, e depois este arquivo.';
  end if;
end $$;

alter table public.usos add column if not exists pago_como text check (pago_como in ('site','pessoal'));
alter table public.usos add column if not exists pago_em timestamptz;   -- quando o cliente avisou
alter table public.usos add column if not exists pago_ok boolean;       -- vazio = a conferir, true = recebido, false = o barbeiro não encontrou

-- o cliente avisa como pagou. Dá para corrigir até o barbeiro confirmar
create or replace function public.informar_pago(p_usos bigint[], p_como text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_como is null or p_como not in ('site','pessoal') then raise exception 'Escolha como pagou'; end if;
  update usos set pago_como = p_como, pago_em = now(), pago_ok = null
    where id = any(p_usos) and cliente_id = auth.uid() and tipo = 'avulso' and valor > 0
      and pago_ok is not true and data > now() - interval '10 days';
  if not found then raise exception 'Este pagamento já foi conferido. Atualize a página'; end if;
end $$;

create or replace function public.conferir_pago(p_usos bigint[], p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode conferir pagamento'; end if;
  if p_ok is null then raise exception 'Escolha se recebeu'; end if;
  update usos set pago_ok = p_ok where id = any(p_usos) and pago_como is not null;
end $$;
revoke execute on function public.informar_pago(bigint[], text), public.conferir_pago(bigint[], boolean) from public, anon;
grant execute on function public.informar_pago(bigint[], text), public.conferir_pago(bigint[], boolean) to authenticated;

-- avisa o painel e o celular do cliente na hora
drop trigger if exists fila_mexeu_pago on public.usos;
create trigger fila_mexeu_pago after update of pago_como, pago_ok on public.usos
  for each statement execute function public.fila_mexeu();

notify pgrst, 'reload schema';
select 'Tudo certo' as resultado;
