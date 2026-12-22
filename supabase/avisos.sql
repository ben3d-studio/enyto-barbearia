-- ===== Mensagem opcional nas noites fechadas =====
-- Rode no Supabase > SQL Editor DEPOIS do datas.sql. Só acrescenta e pode rodar mais de uma vez.

do $$ begin
  if to_regclass('public.noites') is null then
    raise exception 'Rode primeiro o datas.sql e depois este arquivo.';
  end if;
end $$;

alter table public.noites add column if not exists mensagem text;
alter table public.noites drop constraint if exists noites_mensagem;
alter table public.noites add constraint noites_mensagem check (length(trim(mensagem)) between 1 and 120);  -- vazia = aviso padrão

-- noites fechadas de hoje em diante. Qualquer visitante do site pode ver: tem só data, motivo e mensagem
create or replace function public.noites_fechadas() returns table (dia date, situacao text, mensagem text)
language sql security definer set search_path = public stable as $$
  select n.dia, n.situacao, n.mensagem from noites n where n.dia between dia_da_fila() and dia_da_fila() + 60 order by n.dia
$$;
revoke execute on function public.noites_fechadas() from public;
grant execute on function public.noites_fechadas() to anon, authenticated;

notify pgrst, 'reload schema';
