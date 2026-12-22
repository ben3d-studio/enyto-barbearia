-- ===== Preferência do assinante confirmada pelo barbeiro, e senha escondida =====
-- Rode no Supabase > SQL Editor DEPOIS do datas.sql. Pode rodar mais de uma vez.
-- Se rodar o fila.sql de novo, rode este outra vez.
-- Antes: o assinante entrava sozinho na frente dos avulsos.
-- Agora: todos entram no fim, por ordem de chegada, e o assinante sobe quando o barbeiro toca em "Dar preferência".

do $$ begin
  if to_regprocedure('public.fila_apos(date,boolean)') is null then
    raise exception 'Rode primeiro o fila.sql e o datas.sql e depois este arquivo.';
  end if;
end $$;

-- a senha do dia continua sendo gerada, mas só aparece se o barbeiro ligar no painel
alter table public.fila_config add column if not exists mostrar_senha boolean not null default false;
grant update (mostrar_senha) on public.fila_config to authenticated;

-- quem chega entra sempre depois do último da noite
create or replace function public.fila_apos(p_dia date, p_club boolean) returns double precision
language sql security definer set search_path = public stable as $$
  select coalesce(max(ordem), '-infinity') from presencas where dia = p_dia
$$;
revoke execute on function public.fila_apos(date, boolean) from public, anon, authenticated;

-- fixo = lugar dado pelo barbeiro. O assinante passa os que esperam, menos quem já tem lugar dado
create or replace function public.fila_preferir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare eu presencas; antes double precision; depois double precision;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode dar preferência'; end if;
  perform 1 from fila_config where id = 1 for update;
  select * into eu from presencas where id = p_id and status = 'confirmado' and chamado_em is null;
  if not found then return; end if;
  if not eh_club(eu.cliente_id) then raise exception 'A preferência é só para assinante com o plano em dia'; end if;
  select max(ordem) into antes from presencas
    where dia = eu.dia and status = 'confirmado' and chamado_em is null and fixo and ordem < eu.ordem;
  select min(ordem) into depois from presencas
    where dia = eu.dia and status = 'confirmado' and chamado_em is null and ordem < eu.ordem and (antes is null or ordem > antes);
  update presencas set fixo = true, ordem = case
    when depois is null then eu.ordem          -- já está logo depois de quem tem lugar dado
    when antes is null then depois - 1
    else (antes + depois) / 2 end
    where id = eu.id;
end $$;

-- troca de lugar com quem está logo na frente; quem passa alguém com lugar dado fica com lugar dado também
create or replace function public.fila_subir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare eu presencas; outro presencas;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode mudar a ordem'; end if;
  perform 1 from fila_config where id = 1 for update;
  select * into eu from presencas where id = p_id and status = 'confirmado' and chamado_em is null;
  if not found then return; end if;
  select * into outro from presencas where dia = eu.dia and status = 'confirmado' and chamado_em is null
    and (ordem, id) < (eu.ordem, eu.id) order by ordem desc, id desc limit 1;
  if not found then return; end if;
  update presencas set ordem = eu.ordem where id = outro.id;
  update presencas set ordem = outro.ordem, fixo = fixo or outro.fixo where id = eu.id;
end $$;

revoke execute on function public.fila_preferir(bigint), public.fila_subir(bigint) from public, anon;
grant execute on function public.fila_preferir(bigint), public.fila_subir(bigint) to authenticated;

notify pgrst, 'reload schema';
