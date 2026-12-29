-- ===== Indicação por link: o cliente indica um amigo e ganha quando o amigo corta =====
-- Rode no Supabase > SQL Editor DEPOIS do vouchers.sql, do fidelidade-carimbos.sql e do acompanhante.sql, e ANTES de publicar o site novo.
-- Só acrescenta e pode rodar mais de uma vez. Se rodar o fidelidade-carimbos.sql de novo, rode este também, por último.
-- Avulso: 1 carimbo extra por amigo, com no máximo 1 extra por cartão. Os outros esperam o próximo cartão.
-- Assinante, que não junta carimbo: a cada 3 amigos (muda no painel), 1 corte grátis fora dos 4 do plano.

do $$ begin
  if to_regprocedure('public.ja_cortou(uuid, bigint)') is null or to_regprocedure('public.carimbo_tirar(uuid)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'usos' and column_name = 'pessoa') then
    raise exception 'Rode primeiro o vouchers.sql, o fidelidade-carimbos.sql e o acompanhante.sql, e depois este arquivo.';
  end if;
end $$;

create table if not exists public.indicacao_config (
  id int primary key default 1 check (id = 1),
  ligado boolean not null default true,
  meta_assinante int not null default 3 check (meta_assinante between 1 and 12)   -- amigos para o assinante ganhar 1 corte
);
insert into public.indicacao_config (id) values (1) on conflict do nothing;
alter table public.indicacao_config enable row level security;
drop policy if exists "so admin ve e muda" on public.indicacao_config;
create policy "so admin ve e muda" on public.indicacao_config
  for all to authenticated using (public.eh_admin()) with check (public.eh_admin());
revoke all on public.indicacao_config from anon, authenticated;
grant select on public.indicacao_config to authenticated;
grant update (ligado, meta_assinante) on public.indicacao_config to authenticated;

-- o código do link de cada cliente. Nasce quando ele abre a área dele e não muda
create table if not exists public.indicacao_codigos (
  cliente_id uuid primary key references public.clientes on delete cascade,
  codigo text not null,
  chave text not null unique
);
alter table public.indicacao_codigos enable row level security;
revoke all on public.indicacao_codigos from anon, authenticated;

create table if not exists public.indicacoes (
  id bigint generated always as identity primary key,
  padrinho uuid not null references public.clientes on delete cascade,     -- quem indicou
  amigo uuid not null unique references public.clientes on delete cascade, -- cada pessoa é indicada uma vez só
  criado_em timestamptz not null default now(),
  cancelada boolean not null default false,
  valeu_em timestamptz,                                                    -- o amigo cortou e pagou
  uso_id bigint references public.usos on delete set null,                 -- a visita do amigo
  premiada_em timestamptz,                                                 -- já virou carimbo ou corte
  carimbo_id bigint references public.carimbos on delete set null,
  premio_uso bigint references public.usos on delete set null,             -- o corte grátis do assinante
  check (padrinho <> amigo)
);
create index if not exists indicacoes_padrinho on public.indicacoes (padrinho);
create index if not exists indicacoes_uso on public.indicacoes (uso_id);
create index if not exists indicacoes_premio on public.indicacoes (premio_uso);
create index if not exists indicacoes_carimbo on public.indicacoes (carimbo_id);
alter table public.indicacoes enable row level security;
drop policy if exists "so admin ve" on public.indicacoes;
create policy "so admin ve" on public.indicacoes for select to authenticated using (public.eh_admin());
revoke all on public.indicacoes from anon, authenticated;
grant select on public.indicacoes to authenticated;                        -- mudar, só pelas funções abaixo
drop trigger if exists fila_mexeu on public.indicacoes;
create trigger fila_mexeu after insert or update on public.indicacoes
  for each statement execute function public.fila_mexeu();

-- já tem um carimbo de indicação valendo no cartão
create or replace function public.indicacao_no_cartao(p_cliente uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from indicacoes i join carimbos k on k.id = i.carimbo_id
    where i.padrinho = p_cliente and k.premio_id is null and k.dia >= dia_da_fila() - (select validade_dias from fidelidade_config where id = 1))
$$;

-- põe no cartão o próximo carimbo de indicação que estiver esperando, se couber
create or replace function public.indicacao_carimba(p_cliente uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i indicacoes; k bigint;
begin
  perform 1 from clientes where id = p_cliente for update;                 -- dois amigos na mesma hora não põem dois
  if eh_club(p_cliente) or not (select ligado from fidelidade_config where id = 1) or indicacao_no_cartao(p_cliente) then return; end if;
  select * into i from indicacoes where padrinho = p_cliente and valeu_em is not null and premiada_em is null and not cancelada
    order by valeu_em, id limit 1;
  if not found then return; end if;
  insert into carimbos (cliente_id, valor) values (p_cliente, 0) returning id into k;   -- valor 0: ninguém pagou por este carimbo
  update indicacoes set carimbo_id = k, premiada_em = now() where id = i.id;
end $$;

-- a visita do amigo confirma a indicação; a do próprio cliente pode abrir espaço no cartão dele
create or replace function public.indicacao_uso() returns trigger
language plpgsql security definer set search_path = public as $$
declare g indicacao_config; i indicacoes; n int; tel text; comb text;
begin
  if tg_op = 'DELETE' then
    -- desfez a visita do amigo: a indicação volta a esperar, a não ser que o prêmio já tenha sido usado
    for i in select * from indicacoes where uso_id = old.id and premio_uso is null for update loop
      if i.carimbo_id is not null then
        delete from carimbos where id = i.carimbo_id and premio_id is null;
        if not found then continue; end if;
      elsif i.premiada_em is not null then continue;                       -- o barbeiro já tinha tirado o carimbo
      end if;
      update indicacoes set valeu_em = null, uso_id = null, premiada_em = null where id = i.id;
    end loop;
    -- desfez o corte grátis: os amigos voltam a contar
    update indicacoes set premiada_em = null, premio_uso = null where premio_uso = old.id;
    return old;
  end if;

  select * into g from indicacao_config where id = 1;
  if new.tipo = 'premio' and new.servico = 'Corte por indicação' then
    if not eh_club(new.cliente_id) then raise exception 'Este prêmio é do assinante com o plano em dia'; end if;
    if not extract(isodow from dia_da_fila())::int = any ((select dias from fidelidade_config where id = 1)::int[]) then
      raise exception 'Hoje não é dia de usar o prêmio'; end if;
    perform 1 from clientes where id = new.cliente_id for update;          -- toque duplo não gasta duas vezes
    update indicacoes set premiada_em = now(), premio_uso = new.id where id in (
      select id from indicacoes where padrinho = new.cliente_id and valeu_em is not null and premiada_em is null and not cancelada
        order by valeu_em, id limit g.meta_assinante);
    get diagnostics n = row_count;
    if n < g.meta_assinante then raise exception 'Ainda não completou: % de % amigos', n, g.meta_assinante; end if;
    return null;
  end if;

  -- só vale o corte ou combo do próprio amigo, pago por inteiro ou no plano. Voucher, só barba e acompanhante não contam
  if g.ligado and new.pessoa is null and (new.tipo = 'plano' or (new.tipo = 'avulso' and coalesce(new.valor, 0) > 0
      and new.servico !~ ' com voucher( |$)' and new.servico !~ '^Barba( \(R\$|$)')) then
    select servico into comb from combinados where cliente_id = new.cliente_id and starts_with(new.servico, descricao || ' (R$ ');
    select right(regexp_replace(telefone, '\D', '', 'g'), 8) into tel from clientes where id = new.cliente_id;
    if comb is distinct from 'barba' and not exists (   -- a mesma pessoa com dois cadastros conta uma vez
        select 1 from indicacoes o join clientes c on c.id = o.amigo
          where o.amigo <> new.cliente_id and o.valeu_em is not null and length(tel) = 8 and right(regexp_replace(c.telefone, '\D', '', 'g'), 8) = tel) then
      update indicacoes set valeu_em = now(), uso_id = new.id
        where amigo = new.cliente_id and valeu_em is null and not cancelada returning * into i;
      if i.id is not null then
        perform indicacao_carimba(i.padrinho);
        begin   -- aviso com problema nunca trava a visita
          select * into i from indicacoes where id = i.id;
          perform avisos_enviar(jsonb_build_array(jsonb_build_object('cliente', i.padrinho, 'titulo', 'Seu amigo cortou na Enyto!',
            'texto', case when i.carimbo_id is not null then 'Você ganhou 1 carimbo pela indicação.' else 'Sua indicação já conta. Veja na sua área.' end)));
        exception when others then raise warning 'aviso da indicação: %', sqlerrm;
        end;
      end if;
    end if;
  end if;
  perform indicacao_carimba(new.cliente_id);
  return null;
end $$;
drop trigger if exists indicacao_uso on public.usos;
create trigger indicacao_uso after insert on public.usos for each row execute function public.indicacao_uso();   -- roda depois de fidelidade_uso (ordem alfabética)
drop trigger if exists indicacao_desfaz on public.usos;
create trigger indicacao_desfaz before delete on public.usos for each row execute function public.indicacao_uso();

-- o corte por indicação não gasta carimbos: o cartão fidelidade não olha para ele
drop trigger if exists fidelidade_uso on public.usos;
create trigger fidelidade_uso after insert on public.usos
  for each row when (not (new.tipo = 'premio' and new.servico = 'Corte por indicação')) execute function public.fidelidade_uso();

-- ----- barbeiro -----
create or replace function public.indicacao_cancelar(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode cancelar indicação'; end if;
  update indicacoes set cancelada = true where id = p_id and premiada_em is null;
  if not found then raise exception 'O prêmio desta indicação já foi dado. Se precisar, tire o carimbo na linha do cliente'; end if;
end $$;

-- ----- cliente -----
-- o link e o placar de quem está logado. Dos amigos, só quantos: nenhum nome
create or replace function public.minha_indicacao() returns json
language plpgsql security definer set search_path = public as $$
declare g indicacao_config; eu clientes; cod text; base text; sorte text;
  letras constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';               -- sem I, L, O, 0 e 1, que se confundem
begin
  select * into eu from clientes where id = auth.uid();
  if not found or eu.desativado_em is not null then return null; end if;
  select * into g from indicacao_config where id = 1;
  select codigo into cod from indicacao_codigos where cliente_id = eu.id;
  while cod is null loop
    base := left(coalesce(nullif(voucher_chave(split_part(trim(eu.nome), ' ', 1)), ''), 'ENYTO'), 12);
    sorte := md5(gen_random_uuid()::text); cod := base || '-';
    for i in 0..3 loop cod := cod || substr(letras, 1 + ('x' || substr(sorte, 1 + i * 4, 4))::bit(16)::int % length(letras), 1); end loop;
    insert into indicacao_codigos (cliente_id, codigo, chave) values (eu.id, cod, voucher_chave(cod)) on conflict do nothing;
    select codigo into cod from indicacao_codigos where cliente_id = eu.id;   -- outra aba pode ter criado antes
  end loop;
  return (select json_build_object('ligado', g.ligado, 'codigo', cod, 'meta', g.meta_assinante,
      'carimbo', (select ligado from fidelidade_config where id = 1), 'dias', (select dias from fidelidade_config where id = 1),
      'amigos', count(*), 'valeram', count(*) filter (where valeu_em is not null),
      'livres', count(*) filter (where valeu_em is not null and premiada_em is null), 'no_cartao', indicacao_no_cartao(eu.id),
      'de', (select split_part(trim(c.nome), ' ', 1) from indicacoes x join clientes c on c.id = x.padrinho where x.amigo = eu.id and x.valeu_em is null and not x.cancelada))
    from indicacoes where padrinho = eu.id and not cancelada);
end $$;

-- devolve '' quando deu certo, ou o motivo. (Não usa erro, para a tentativa ficar contada.)
create or replace function public.usar_indicacao(p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
declare eu clientes; dono clientes;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  select * into eu from clientes where id = auth.uid() for update;
  if not found or eu.desativado_em is not null or eu.admin then return 'Este cadastro não pode usar indicação.'; end if;
  if not (select ligado from indicacao_config where id = 1) then return 'As indicações estão pausadas no momento.'; end if;
  if (select count(*) from voucher_erros where cliente_id = eu.id and em > now() - interval '1 hour') >= 10 then
    return 'Muitas tentativas. Espere uma hora ou fale com o barbeiro.'; end if;
  select c.* into dono from indicacao_codigos k join clientes c on c.id = k.cliente_id where k.chave = voucher_chave(p_codigo) and c.desativado_em is null;
  if not found then
    insert into voucher_erros (cliente_id) values (eu.id);
    return 'Não encontramos esta indicação. Peça o link de novo ao seu amigo.';
  end if;
  if dono.id = eu.id then return 'Este é o seu link. Mande para um amigo que ainda não cortou na Enyto.'; end if;
  if exists (select 1 from indicacoes where amigo = eu.id and padrinho = dono.id) then return ''; end if;
  if exists (select 1 from indicacoes where amigo = eu.id) then return 'Você já veio pela indicação de outra pessoa.'; end if;
  if ja_cortou(eu.id) or eh_club(eu.id) then return 'A indicação é só para quem nunca cortou na Enyto, e você já é cliente da casa.'; end if;
  if length(regexp_replace(eu.telefone, '\D', '', 'g')) < 10 then return 'Complete seu WhatsApp no cadastro e abra o link da indicação de novo.'; end if;
  if right(regexp_replace(eu.telefone, '\D', '', 'g'), 8) = right(regexp_replace(dono.telefone, '\D', '', 'g'), 8) then
    return 'Este cadastro tem o mesmo WhatsApp de quem indicou.'; end if;
  insert into indicacoes (padrinho, amigo) values (dono.id, eu.id);
  return '';
end $$;

revoke execute on function public.indicacao_no_cartao(uuid), public.indicacao_carimba(uuid), public.indicacao_uso(), public.indicacao_cancelar(bigint),
  public.minha_indicacao(), public.usar_indicacao(text) from public, anon, authenticated;
grant execute on function public.indicacao_cancelar(bigint), public.minha_indicacao(), public.usar_indicacao(text) to authenticated;

notify pgrst, 'reload schema';

-- resposta que aparece embaixo quando dá certo
select 'Tudo certo. Pode avisar o Claude.' as resultado, case when ligado then 'ligada' else 'desligada' end as indicacao, meta_assinante as amigos_do_assinante from public.indicacao_config where id = 1;
