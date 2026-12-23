-- ===== Termos da barbearia para quem não é assinante =====
-- Rode no Supabase > SQL Editor DEPOIS do assinatura.sql. Pode rodar mais de uma vez.
-- Se rodar o assinatura.sql de novo, rode este outra vez. O aceite fica na mesma tabela do regulamento, com plano 'avulso' e valor 0.

do $$ begin
  if to_regclass('public.aceites') is null then raise exception 'Rode primeiro o assinatura.sql, e depois este arquivo.'; end if;
end $$;

alter table public.aceites drop constraint if exists aceites_plano_check;
alter table public.aceites add constraint aceites_plano_check check (plano in ('corte','combo','avulso'));

create or replace function public.aceitar_regulamento(p_plano text, p_versao text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_plano is null or p_plano not in ('corte','combo','avulso') then raise exception 'Escolha o plano'; end if;
  insert into aceites (cliente_id, plano, valor, versao)
  values (auth.uid(), p_plano, case p_plano when 'combo' then 150 when 'corte' then 120 else 0 end, p_versao)
  on conflict (cliente_id, plano, versao) do nothing;
end $$;
revoke execute on function public.aceitar_regulamento(text, text) from public, anon;
grant execute on function public.aceitar_regulamento(text, text) to authenticated;

notify pgrst, 'reload schema';
