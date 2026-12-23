-- ===== O barbeiro põe o cliente na fila de outra noite =====
-- Rode no Supabase > SQL Editor DEPOIS do datas.sql e do barba.sql. Pode rodar mais de uma vez.

do $$ begin
  if to_regprocedure('public.reservar_noite(date, text)') is null or public.valor_do_uso('avulso', 'Barba') is null then
    raise exception 'Rode primeiro o datas.sql e o barba.sql, e depois este arquivo.';
  end if;
end $$;

-- p_servico: corte, combo, barba ou combinado (o valor vem do banco).
-- O barbeiro pode passar da antecedência, pôr em noite lotada e marcar mais de uma noite para o mesmo cliente.
-- aceito = false: no dia, o cliente confirma que vem, igual a quem reservou sozinho.
create or replace function public.marcar_noite(p_cliente uuid, p_dia date, p_servico text) returns void
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila(); k combinados;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode pôr um cliente na fila'; end if;
  if p_servico is null or p_servico not in ('corte','combo','barba','combinado') then raise exception 'Escolha o serviço'; end if;
  if p_dia is null or p_dia <= hoje then raise exception 'Escolha uma data depois de hoje'; end if;
  if p_dia > hoje + 60 then raise exception 'Dá para marcar com até 60 dias de antecedência'; end if;
  if extract(isodow from p_dia) > 5 then raise exception 'A fila abre de segunda a sexta'; end if;
  perform 1 from clientes where id = p_cliente;
  if not found then raise exception 'Este cadastro não existe mais'; end if;
  perform 1 from fila_config where id = 1 for update;   -- toque duplo não marca duas vezes
  if exists (select 1 from noites where dia = p_dia and situacao = 'folga') then raise exception 'Você não atende nessa noite. Abra a data primeiro'; end if;
  if exists (select 1 from presencas where cliente_id = p_cliente and dia = p_dia and status = 'confirmado') then raise exception 'Este cliente já está na lista dessa noite'; end if;
  if p_servico = 'combinado' then
    select * into k from combinados where cliente_id = p_cliente;
    if not found then raise exception 'Este combinado não existe mais. Atualize a página.'; end if;
  end if;
  delete from presencas where cliente_id = p_cliente and dia = p_dia;   -- tinha sido tirado desta noite: entra de novo, no fim
  insert into presencas (cliente_id, dia, servico, aceito, criado_em, descricao, pessoas, valor, minutos)
  values (p_cliente, p_dia, coalesce(k.servico, p_servico), false, clock_timestamp(), k.descricao, coalesce(k.pessoas, 1), k.valor, k.minutos);
end $$;
revoke execute on function public.marcar_noite(uuid, date, text) from public, anon;
grant execute on function public.marcar_noite(uuid, date, text) to authenticated;

notify pgrst, 'reload schema';
