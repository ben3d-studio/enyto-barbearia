-- ===== Vouchers: o assinante indica um amigo, que ganha desconto na primeira visita =====
-- Rode no Supabase > SQL Editor DEPOIS do ficha.sql e ANTES de publicar o site novo.
-- Só acrescenta e pode rodar mais de uma vez. Não muda nenhuma função da fila.
-- O barbeiro cria o código no painel. O convidado digita o código na área dele e o desconto entra sozinho na fila.

do $$ begin
  if to_regprocedure('public.valor_do_uso(text, text)') is null or to_regclass('public.carimbos') is null or to_regclass('public.noites') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fidelidade_config' and column_name = 'barba_carimba') then
    raise exception 'Rode primeiro o fidelidade.sql, o datas.sql, o ficha.sql e o barba.sql, e depois este arquivo.';
  end if;
end $$;

-- regras dos próximos vouchers (uma linha só, mudadas no painel). Os já criados não mudam
create table if not exists public.voucher_config (
  id int primary key default 1 check (id = 1),
  desconto int not null default 50 check (desconto between 1 and 100),               -- em qualquer serviço
  em_reais boolean not null default false,                                           -- false = em %, true = em R$
  limite_mes int not null default 1 check (limite_mes between 0 and 20),             -- por assinante
  validade_dias int not null default 15 check (validade_dias between 1 and 90),
  dias int[] not null default '{1,2,3,4}' check (cardinality(dias) > 0 and dias <@ '{1,2,3,4,5}'::int[])  -- 1 = segunda
);
insert into public.voucher_config (id) values (1) on conflict do nothing;
alter table public.voucher_config enable row level security;
drop policy if exists "so admin ve e muda" on public.voucher_config;
create policy "so admin ve e muda" on public.voucher_config
  for all to authenticated using (public.eh_admin()) with check (public.eh_admin());
revoke all on public.voucher_config from anon, authenticated;
grant select on public.voucher_config to authenticated;
grant update (desconto, em_reais, limite_mes, validade_dias, dias) on public.voucher_config to authenticated;

create table if not exists public.vouchers (
  id bigint generated always as identity primary key,
  codigo text not null check (length(codigo) between 4 and 24),
  chave text not null unique,                                              -- o código só com letras e números
  padrinho uuid references public.clientes on delete set null,             -- o assinante que dá. Vazio = da barbearia
  para text check (length(para) <= 60),                                    -- anotação do barbeiro
  desconto int not null check (desconto between 1 and 100),
  em_reais boolean not null default false,                                 -- false = em %, true = em R$
  dias int[] not null,
  vence date not null,                                                     -- último dia em que vale
  so_novo boolean not null default true,                                   -- só para quem nunca cortou na Enyto
  status text not null default 'aberto' check (status in ('aberto','ativado','usado','vencido','cancelado')),
  cliente_id uuid references public.clientes on delete set null,           -- o convidado
  uso_id bigint references public.usos on delete set null,                 -- a visita em que foi usado
  mes date not null default date_trunc('month', public.dia_da_fila())::date,
  criado_em timestamptz not null default now(),
  ativado_em timestamptz
);
create unique index if not exists voucher_um_ativo on public.vouchers (cliente_id) where status = 'ativado';
create unique index if not exists voucher_uma_vez on public.vouchers (cliente_id) where so_novo and status in ('ativado','usado');
create index if not exists voucher_padrinho on public.vouchers (padrinho, mes);
alter table public.vouchers enable row level security;
drop policy if exists "so admin ve" on public.vouchers;
create policy "so admin ve" on public.vouchers for select to authenticated using (public.eh_admin());
revoke all on public.vouchers from anon, authenticated;
grant select on public.vouchers to authenticated;                          -- mudar, só pelas funções abaixo
drop trigger if exists fila_mexeu on public.vouchers;
create trigger fila_mexeu after insert or update on public.vouchers
  for each statement execute function public.fila_mexeu();

-- códigos errados: no máximo 10 por hora, para ninguém ficar adivinhando
create table if not exists public.voucher_erros (
  cliente_id uuid not null references public.clientes on delete cascade,
  em timestamptz not null default now()
);
create index if not exists voucher_erros_cliente on public.voucher_erros (cliente_id, em);
alter table public.voucher_erros enable row level security;
revoke all on public.voucher_erros from anon, authenticated;

create or replace function public.voucher_chave(p text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(translate(upper(coalesce(p, '')), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'AAAAAEEEEIIIIOOOOOUUUUCN'), '[^A-Z0-9]', '', 'g')
$$;

-- já cortou na Enyto: tem visita nesta ficha ou em outra com o mesmo WhatsApp
create or replace function public.ja_cortou(p_cliente uuid, p_fora bigint default null) returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from usos u where u.id is distinct from p_fora and (u.cliente_id = p_cliente or u.cliente_id in (
      select o.id from clientes o, clientes c where c.id = p_cliente and o.id <> c.id
        and length(regexp_replace(c.telefone, '\D', '', 'g')) >= 10
        and right(regexp_replace(o.telefone, '\D', '', 'g'), 8) = right(regexp_replace(c.telefone, '\D', '', 'g'), 8))))
$$;

-- quanto o convidado paga, já com o desconto
create or replace function public.voucher_preco(p_servico text, p_desconto int, p_em_reais boolean) returns numeric
language sql stable set search_path = public as $$
  select greatest(0, round(case when p_em_reais then valor_do_uso('avulso', p_servico) - p_desconto
                                else valor_do_uso('avulso', p_servico) * (100 - p_desconto) / 100 end, 2))
$$;

-- o voucher que vale para este cliente nesta noite, se houver
create or replace function public.voucher_para(p_cliente uuid, p_dia date, p_fora bigint default null) returns public.vouchers
language sql security definer set search_path = public stable as $$
  select v.* from vouchers v where v.cliente_id = p_cliente and v.status = 'ativado'
    and v.vence >= p_dia and extract(isodow from p_dia)::int = any (v.dias)
    and not eh_club(p_cliente) and not (v.so_novo and ja_cortou(p_cliente, p_fora)) limit 1
$$;

-- ----- o desconto entra sozinho no lugar da fila -----
-- usa os mesmos campos do preço combinado. Se o barbeiro puser um combinado, vale o combinado.
alter table public.presencas add column if not exists voucher_id bigint references public.vouchers on delete set null;

create or replace function public.voucher_na_fila() returns trigger
language plpgsql security definer set search_path = public as $$
declare v vouchers; serv text := case new.servico when 'combo' then 'Corte + barba' when 'barba' then 'Barba' else 'Corte' end;
begin
  if new.cliente_id is null or new.status <> 'confirmado' then return new; end if;
  if new.valor is not null then
    if tg_op = 'INSERT' or new.valor is distinct from old.valor or new.descricao is distinct from old.descricao then new.voucher_id := null; end if;
    return new;
  end if;
  new.voucher_id := null;
  if new.servico is null then return new; end if;
  v := voucher_para(new.cliente_id, new.dia);
  if v.id is not null then
    new.voucher_id := v.id;
    new.descricao := serv || ' com voucher';
    new.valor := voucher_preco(serv, v.desconto, v.em_reais);
  end if;
  return new;
end $$;
drop trigger if exists voucher_na_fila on public.presencas;
create trigger voucher_na_fila before insert or update on public.presencas      -- roda depois de fila_limpa_combinado (ordem alfabética)
  for each row execute function public.voucher_na_fila();

-- ativou, cancelou ou mudou a validade: refaz a conta de quem já está na lista
create or replace function public.voucher_refaz(p_cliente uuid) returns void
language sql security definer set search_path = public as $$
  update presencas set valor = null, descricao = null
    where cliente_id = p_cliente and dia >= dia_da_fila() and status = 'confirmado' and (voucher_id is not null or valor is null)
$$;

-- ----- a visita gasta o voucher; desfazer a visita devolve -----
create or replace function public.voucher_uso() returns trigger
language plpgsql security definer set search_path = public as $$
declare v vouchers;
begin
  if tg_op = 'DELETE' then
    -- se a pessoa já ativou outro voucher, este volta a ficar livre para dar
    update vouchers x set uso_id = null,
      status = case when o.tem then 'aberto' else 'ativado' end, cliente_id = case when o.tem then null else x.cliente_id end
      from (select exists (select 1 from vouchers where cliente_id = old.cliente_id and status = 'ativado') as tem) o
      where x.uso_id = old.id and x.status = 'usado';
    return old;
  end if;
  if new.tipo <> 'avulso' or new.servico !~ ' com voucher( |$)' then return null; end if;
  perform 1 from vouchers where cliente_id = new.cliente_id and status = 'ativado' for update;   -- toque duplo não usa duas vezes
  v := voucher_para(new.cliente_id, ((new.data at time zone 'America/Recife') - interval '4 hours')::date, new.id);
  if v.id is null then raise exception 'Este voucher não vale mais: já foi usado, venceu ou foi cancelado'; end if;
  if new.valor is distinct from voucher_preco(split_part(new.servico, ' com voucher', 1), v.desconto, v.em_reais) then
    raise exception 'O valor não confere com o voucher. Atualize a página'; end if;
  update vouchers set status = 'usado', uso_id = new.id where id = v.id;
  return null;
end $$;
drop trigger if exists voucher_uso on public.usos;
create trigger voucher_uso after insert on public.usos for each row execute function public.voucher_uso();
drop trigger if exists voucher_devolve on public.usos;
create trigger voucher_devolve before delete on public.usos for each row execute function public.voucher_uso();

-- o cadastro do convidado foi excluído antes de usar: o código volta a ficar livre
create or replace function public.voucher_solta() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.cliente_id is null and new.status = 'ativado' then new.status := 'aberto'; new.ativado_em := null; end if;
  return new;
end $$;
drop trigger if exists voucher_solta on public.vouchers;
create trigger voucher_solta before update on public.vouchers for each row execute function public.voucher_solta();

-- ----- barbeiro -----
create or replace function public.criar_voucher(p_padrinho uuid default null, p_para text default null, p_codigo text default null,
  p_desconto int default null, p_em_reais boolean default false, p_so_novo boolean default true) returns text
language plpgsql security definer set search_path = public as $$
declare c voucher_config; q clientes; cod text; base text;
  letras constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';               -- sem I, L, O, 0 e 1, que se confundem
  sorte text;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode criar voucher'; end if;
  select * into c from voucher_config where id = 1 for update;             -- toque duplo não passa do limite
  if p_padrinho is not null then
    select * into q from clientes where id = p_padrinho;
    if not eh_club(p_padrinho) then raise exception 'Só assinante com o plano em dia recebe voucher para dar'; end if;
    if (select count(*) from vouchers where padrinho = p_padrinho and mes = date_trunc('month', dia_da_fila())::date and status <> 'cancelado') >= c.limite_mes then
      raise exception '% já recebeu o voucher deste mês', split_part(q.nome, ' ', 1); end if;
  end if;
  if p_desconto not between 1 and 100 then raise exception 'O desconto precisa ser de 1 a 100'; end if;
  if length(trim(coalesce(p_codigo, ''))) > 0 then
    cod := regexp_replace(upper(trim(p_codigo)), '\s+', '-', 'g');
    if length(voucher_chave(cod)) < 4 or length(cod) > 24 then raise exception 'O código precisa ter de 4 a 24 letras ou números'; end if;
    if exists (select 1 from vouchers where chave = voucher_chave(cod)) then raise exception 'Este código já existe. Escolha outro'; end if;
  else
    base := left(coalesce(nullif(voucher_chave(split_part(trim(coalesce(q.nome, '')), ' ', 1)), ''), 'ENYTO'), 12);
    loop
      sorte := md5(gen_random_uuid()::text); cod := base || '-';
      for i in 0..3 loop cod := cod || substr(letras, 1 + ('x' || substr(sorte, 1 + i * 4, 4))::bit(16)::int % length(letras), 1); end loop;
      exit when not exists (select 1 from vouchers where chave = voucher_chave(cod));
    end loop;
  end if;
  insert into vouchers (codigo, chave, padrinho, para, desconto, em_reais, dias, vence, so_novo)
  values (cod, voucher_chave(cod), p_padrinho, nullif(trim(coalesce(p_para, '')), ''), coalesce(p_desconto, c.desconto),
          case when p_desconto is null then c.em_reais else coalesce(p_em_reais, false) end, c.dias, dia_da_fila() + c.validade_dias, p_padrinho is not null or coalesce(p_so_novo, true));
  return cod;
end $$;

-- um para cada assinante em dia que ainda não recebeu neste mês
create or replace function public.criar_vouchers_do_mes() returns int
language plpgsql security definer set search_path = public as $$
declare q record; n int := 0;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode criar voucher'; end if;
  perform 1 from voucher_config where id = 1 for update;
  if (select limite_mes from voucher_config where id = 1) < 1 then return 0; end if;
  for q in select id from clientes where eh_club(id) and not admin and desativado_em is null
      and not exists (select 1 from vouchers v where v.padrinho = clientes.id and v.mes = date_trunc('month', dia_da_fila())::date and v.status <> 'cancelado') loop
    perform criar_voucher(q.id); n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.mudar_voucher(p_id bigint, p_para text, p_vence date, p_desconto int, p_em_reais boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v vouchers;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode mudar voucher'; end if;
  if p_vence is null or p_vence < dia_da_fila() then raise exception 'A validade precisa ser de hoje em diante'; end if;
  if p_desconto is null or p_desconto not between 1 and 100 then raise exception 'O desconto precisa ser de 1 a 100'; end if;
  perform 1 from fila_config where id = 1 for update;
  update vouchers set para = nullif(trim(coalesce(p_para, '')), ''), vence = p_vence, desconto = p_desconto, em_reais = coalesce(p_em_reais, false)
    where id = p_id and status in ('aberto','ativado') returning * into v;
  if not found then raise exception 'Este voucher já foi usado ou cancelado'; end if;
  if v.cliente_id is not null then perform voucher_refaz(v.cliente_id); end if;
end $$;

create or replace function public.cancelar_voucher(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v vouchers;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode cancelar voucher'; end if;
  perform 1 from fila_config where id = 1 for update;
  update vouchers set status = 'cancelado' where id = p_id and status in ('aberto','ativado') returning * into v;
  if not found then raise exception 'Este voucher já foi usado ou cancelado'; end if;
  if v.cliente_id is not null then perform voucher_refaz(v.cliente_id); end if;
end $$;

-- ----- cliente -----
-- devolve '' quando deu certo, ou o motivo. (Não usa erro, para a tentativa ficar contada.)
create or replace function public.ativar_voucher(p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
declare v vouchers; eu clientes; hoje date := dia_da_fila();
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  perform 1 from fila_config where id = 1 for update;
  select * into eu from clientes where id = auth.uid() for update;
  if not found or eu.desativado_em is not null then return 'Este cadastro não pode usar voucher. Fale com o barbeiro.'; end if;
  delete from voucher_erros where em < now() - interval '1 day';
  if (select count(*) from voucher_erros where cliente_id = eu.id and em > now() - interval '1 hour') >= 10 then
    return 'Muitas tentativas. Espere uma hora ou fale com o barbeiro.'; end if;
  select * into v from vouchers where chave = voucher_chave(p_codigo) for update;
  if not found then
    insert into voucher_erros (cliente_id) values (eu.id);
    return 'Não encontramos este código. Confira as letras e os números.';
  end if;
  if v.cliente_id = eu.id and v.status = 'ativado' and v.vence >= hoje then return ''; end if;
  if v.status = 'cancelado' then return 'Este voucher foi cancelado pela barbearia.'; end if;
  if v.status <> 'aberto' then return 'Este voucher já foi usado. Cada código vale uma vez.'; end if;
  if v.vence < hoje then return 'Este voucher venceu em ' || to_char(v.vence, 'DD/MM') || '.'; end if;
  if v.padrinho = eu.id then return 'Este voucher é para você dar a um amigo.'; end if;
  if eh_club(eu.id) then return 'Você já é assinante do Enyto Club, e o voucher é para quem ainda não é.'; end if;
  if v.so_novo then
    if length(regexp_replace(eu.telefone, '\D', '', 'g')) < 10 then return 'Complete seu WhatsApp no cadastro antes de usar o voucher.'; end if;
    if ja_cortou(eu.id) then return 'Este voucher é só para a primeira vez na Enyto, e você já é cliente da casa.'; end if;
    if exists (select 1 from vouchers o, clientes c where o.cliente_id = c.id and c.id <> eu.id and o.so_novo and o.status = 'ativado' and o.vence >= hoje
        and right(regexp_replace(c.telefone, '\D', '', 'g'), 8) = right(regexp_replace(eu.telefone, '\D', '', 'g'), 8)) then
      return 'Já existe um voucher ativo com este WhatsApp. É um por pessoa.'; end if;
  end if;
  update vouchers set status = 'vencido' where cliente_id = eu.id and status = 'ativado' and vence < hoje;
  if exists (select 1 from vouchers where cliente_id = eu.id and status = 'ativado') then return 'Você já tem um voucher ativo. Use esse primeiro.'; end if;
  update vouchers set status = 'ativado', cliente_id = eu.id, ativado_em = now() where id = v.id;
  perform voucher_refaz(eu.id);
  return '';
end $$;

-- o que o cliente pode ver: o voucher que ele ativou e, se for assinante, os que ele tem para dar.
-- Do convidado, o assinante só sabe se usou ou não.
create or replace function public.meus_vouchers() returns json
language sql security definer set search_path = public stable as $$
  select json_build_object(
    'meu', (select json_build_object('codigo', v.codigo, 'desconto', v.desconto, 'em_reais', v.em_reais, 'dias', v.dias, 'vence', v.vence, 'so_novo', v.so_novo,
              'de', (select split_part(trim(nome), ' ', 1) from clientes where id = v.padrinho))
            from vouchers v where v.cliente_id = auth.uid() and v.status = 'ativado' and v.vence >= dia_da_fila()
              and not eh_club(auth.uid()) and not (v.so_novo and ja_cortou(auth.uid())) limit 1),
    'dar', coalesce((select json_agg(json_build_object('codigo', v.codigo, 'desconto', v.desconto, 'em_reais', v.em_reais, 'dias', v.dias, 'vence', v.vence,
              'status', case when v.status in ('aberto','ativado') and v.vence < dia_da_fila() then 'vencido' else v.status end) order by v.id desc)
            from vouchers v where v.padrinho = auth.uid() and v.status <> 'cancelado' and v.mes >= date_trunc('month', dia_da_fila())::date - interval '1 month'), '[]'::json),
    'carimbo', coalesce((select ligado from fidelidade_config where id = 1), false),
    'barba_carimba', coalesce((select barba_carimba from fidelidade_config where id = 1), false))
$$;

revoke execute on function public.voucher_chave(text), public.voucher_preco(text, int, boolean), public.ja_cortou(uuid, bigint), public.voucher_para(uuid, date, bigint), public.voucher_na_fila(),
  public.voucher_refaz(uuid), public.voucher_uso(), public.voucher_solta(), public.criar_voucher(uuid, text, text, int, boolean, boolean), public.criar_vouchers_do_mes(),
  public.mudar_voucher(bigint, text, date, int, boolean), public.cancelar_voucher(bigint), public.ativar_voucher(text), public.meus_vouchers() from public, anon, authenticated;
grant execute on function public.criar_voucher(uuid, text, text, int, boolean, boolean), public.criar_vouchers_do_mes(), public.mudar_voucher(bigint, text, date, int, boolean),
  public.cancelar_voucher(bigint), public.ativar_voucher(text), public.meus_vouchers() to authenticated;

notify pgrst, 'reload schema';
