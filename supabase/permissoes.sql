-- Rode no SQL Editor do Supabase (uma vez). Libera as tabelas para quem está logado.
-- As regras de segurança (RLS) continuam valendo: cada cliente só vê o que é dele.
grant usage on schema public to anon, authenticated;
grant select, update on public.clientes to authenticated;
grant select, insert, delete on public.usos to authenticated;
grant select, insert, update, delete on public.presencas to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.eh_admin() to authenticated;
