-- ===== Senha provisória para o cliente que esqueceu =====
-- Rode no Supabase > SQL Editor, por último. Só acrescenta e pode rodar mais de uma vez.
-- O barbeiro cria a senha no painel e manda pelo WhatsApp. Ao entrar com ela, o cliente cria a dele.

create extension if not exists pgcrypto with schema extensions;

-- true = entrou com senha provisória e ainda precisa criar a dele
alter table public.clientes add column if not exists trocar_senha boolean not null default false;

create or replace function public.criar_senha_provisoria(p_cliente uuid) returns text
language plpgsql security definer set search_path = public as $$
declare letras constant text := 'abcdefghjkmnpqrstuvwxyz23456789';   -- sem i, l, o, 0 e 1, que se confundem
  sorte bytea := extensions.gen_random_bytes(8); senha text := ''; c clientes;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode criar senha provisória'; end if;
  select * into c from clientes where id = p_cliente for update;
  if not found then raise exception 'Este cadastro não existe mais'; end if;
  if c.admin or c.id = auth.uid() then raise exception 'A senha do barbeiro não pode ser trocada por aqui'; end if;
  for i in 0..7 loop senha := senha || substr(letras, 1 + get_byte(sorte, i) % length(letras), 1); end loop;
  update auth.users set encrypted_password = extensions.crypt(senha, extensions.gen_salt('bf', 10)), updated_at = now() where id = p_cliente;
  if not found then raise exception 'Este cadastro não tem login'; end if;
  update clientes set trocar_senha = true where id = p_cliente;
  return senha;                                       -- só aparece agora: no banco fica embaralhada
end $$;

-- o cliente avisa que já criou a dele
create or replace function public.senha_trocada() returns void
language sql security definer set search_path = public as $$
  update clientes set trocar_senha = false where id = auth.uid() and trocar_senha
$$;

revoke execute on function public.criar_senha_provisoria(uuid), public.senha_trocada() from public, anon;
grant execute on function public.criar_senha_provisoria(uuid), public.senha_trocada() to authenticated;

notify pgrst, 'reload schema';
