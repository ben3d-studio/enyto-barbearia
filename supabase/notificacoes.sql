-- ===== Avisos da fila no celular =====
-- Rode no Supabase > SQL Editor, por último. Só acrescenta e pode rodar mais de uma vez.
-- Depois de publicar o site, abra o painel e toque em "Ligar avisos". Sem isso, nada é enviado.
--
-- Como funciona: a fila anda > o banco vê quem ganhou lugar > chama barbeariadoenyto.com.br/avisar
-- (servidor.js) > o Google ou a Apple entrega no celular. O aviso leva só a contagem, nunca o nome de outro cliente.

do $$ begin
  if to_regprocedure('public.reservar_noite(date, text)') is null then
    raise exception 'Rode primeiro o datas.sql e depois este arquivo.';
  end if;
end $$;

create extension if not exists pg_net with schema extensions;

-- chaves que identificam a barbearia para o Google e a Apple. O painel cria; ninguém lê pelo site
create table if not exists public.avisos_config (
  id int primary key default 1 check (id = 1),
  ligado boolean not null default false,
  publica text,
  privada text
);
insert into public.avisos_config (id) values (1) on conflict do nothing;
alter table public.avisos_config enable row level security;
revoke all on public.avisos_config from anon, authenticated;

-- celulares que pediram para receber
create table if not exists public.aparelhos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.clientes on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  visto_em timestamptz not null default now()
);
create index if not exists aparelhos_cliente on public.aparelhos (cliente_id, visto_em desc);
alter table public.aparelhos enable row level security;
revoke all on public.aparelhos from anon, authenticated;

-- em que ponto cada um estava no último aviso: -1 = na cadeira, 0 = é o próximo, 1 ou mais = pessoas na frente
create table if not exists public.avisos_fila (
  presenca_id bigint primary key references public.presencas on delete cascade,
  ponto int not null,
  menor int not null
);
alter table public.avisos_fila enable row level security;
revoke all on public.avisos_fila from anon, authenticated;

-- manda para o site entregar. p_avisos = [{"cliente": uuid, "titulo": ..., "texto": ..., "forte": true}]
create or replace function public.avisos_enviar(p_avisos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c avisos_config; lote jsonb;
begin
  select * into c from avisos_config where id = 1;
  if not c.ligado or c.privada is null then return; end if;
  -- celular que desinstalou ou bloqueou: o site respondeu quais, e eles saem da lista
  delete from aparelhos where id in (
    select m::bigint from net._http_response r,
      jsonb_array_elements_text(case when r.status_code = 200 and r.content like '{"mortos":[%' then r.content::jsonb->'mortos' else '[]'::jsonb end) m);
  for lote in
    select jsonb_agg(j) from (
      select (row_number() over () - 1) / 40 as n, jsonb_build_object('id', a.id, 'endpoint', a.endpoint, 'p256dh', a.p256dh, 'auth', a.auth,
        'titulo', x->>'titulo', 'texto', x->>'texto', 'forte', coalesce((x->>'forte')::boolean, false)) as j
      from jsonb_array_elements(p_avisos) x join aparelhos a on a.cliente_id = (x->>'cliente')::uuid
    ) t group by n
  loop
    perform net.http_post(url := 'https://barbeariadoenyto.com.br/avisar',
      body := jsonb_build_object('publica', c.publica, 'privada', c.privada, 'avisos', lote), timeout_milliseconds := 15000);
  end loop;
end $$;

-- roda quando o movimento da fila termina (deferred), então vê só o resultado final:
-- finalizar um e chamar o próximo conta como um movimento só
create or replace function public.avisos_da_fila() returns trigger
language plpgsql security definer set search_path = public as $$
declare hoje date := dia_da_fila(); cadeira int; r record; msgs jsonb := '[]'; avisa boolean;
begin
  if not (select ligado from avisos_config where id = 1) then return null; end if;
  select sum(pessoas) into cadeira from presencas where dia = hoje and status = 'confirmado' and chamado_em is not null;
  delete from avisos_fila a using presencas p where p.id = a.presenca_id and (p.dia <> hoje or p.status <> 'confirmado');
  for r in
    with f as (   -- a mesma fila que o cliente vê em fila_agora()
      select p.id, p.cliente_id, p.criado_em, coalesce(sum(p.pessoas) over (order by p.ordem, p.id rows between unbounded preceding and 1 preceding), 0) as antes
      from presencas p, fila_config c where c.id = 1 and p.dia = hoje and p.status = 'confirmado' and p.chamado_em is null
        and (p.aceito or not c.confirmar_no_dia or not fila_comecou())
    ), v as (
      select id, cliente_id, criado_em, case when antes = 0 then 0 else antes + coalesce(cadeira, 0) end::int as ponto from f
      union all
      select id, cliente_id, criado_em, -1 from presencas where dia = hoje and status = 'confirmado' and chamado_em is not null
    )
    select v.*, a.ponto as era, a.menor from v left join avisos_fila a on a.presenca_id = v.id
  loop
    if r.era = r.ponto then continue; end if;
    avisa := case
      when r.era is null then r.ponto = -1 or (r.ponto = 0 and cadeira is not null and r.criado_em < now() - interval '2 minutes')
      when r.ponto <= 0 then r.ponto < r.era
      else r.ponto < r.menor end;   -- não repete um número que a pessoa já recebeu
    insert into avisos_fila as a (presenca_id, ponto, menor) values (r.id, r.ponto, r.ponto)
      on conflict (presenca_id) do update set ponto = excluded.ponto, menor = least(a.menor, excluded.menor);
    if avisa and r.cliente_id is not null then
      msgs := msgs || jsonb_build_object('cliente', r.cliente_id, 'forte', r.ponto <= 0,
        'titulo', case r.ponto when -1 then 'É a sua vez!' when 0 then 'Você é o próximo!'
          when 1 then 'Falta 1 pessoa na sua frente' else 'Faltam ' || r.ponto || ' pessoas na sua frente' end,
        'texto', case when r.ponto = -1 then 'Pode sentar na cadeira.'
          when r.ponto = 0 and cadeira is null and not fila_comecou() then 'O atendimento começa às 20h.'
          when r.ponto = 0 then 'Pode vir chegando.'
          else 'A fila andou. Toque para ver a espera.' end);
    end if;
  end loop;
  if msgs <> '[]' then perform avisos_enviar(msgs); end if;
  return null;
exception when others then
  raise warning 'avisos da fila: %', sqlerrm;   -- aviso com problema nunca trava a fila
  return null;
end $$;
drop trigger if exists avisos_da_fila on public.presencas;
create constraint trigger avisos_da_fila after insert or update or delete on public.presencas
  deferrable initially deferred for each row execute function public.avisos_da_fila();

-- ----- cliente -----
-- chave pública, para o celular se inscrever. Vazio = avisos desligados
create or replace function public.avisos_chave() returns text
language sql security definer set search_path = public stable as $$
  select publica from avisos_config where id = 1 and ligado
$$;

-- guarda este celular. Na primeira vez, manda um aviso de teste
create or replace function public.avisos_salvar(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
declare dono uuid;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro'; end if;
  if p_endpoint is null or p_endpoint !~ '^https://[^/]+/' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 80 and 100 or coalesce(length(p_auth), 0) not between 16 and 40 then
    raise exception 'Este celular não aceitou os avisos'; end if;
  select cliente_id into dono from aparelhos where endpoint = p_endpoint;
  insert into aparelhos (cliente_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
    on conflict (endpoint) do update set cliente_id = excluded.cliente_id, p256dh = excluded.p256dh, auth = excluded.auth, visto_em = now();
  -- no máximo 5 celulares por cliente: ficam os usados por último
  delete from aparelhos where cliente_id = auth.uid() and id not in (
    select id from aparelhos where cliente_id = auth.uid() order by visto_em desc, id desc limit 5);
  if dono is distinct from auth.uid() then
    begin
      perform avisos_enviar(jsonb_build_array(jsonb_build_object('cliente', auth.uid(), 'titulo', 'Avisos ligados',
        'texto', 'Quando a fila andar, você recebe aqui.')));
    exception when others then raise warning 'aviso de teste: %', sqlerrm; end;
  end if;
end $$;

create or replace function public.avisos_tirar(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from aparelhos where endpoint = p_endpoint and cliente_id = auth.uid()
$$;

-- ----- painel do barbeiro -----
create or replace function public.avisos_painel() returns json
language plpgsql security definer set search_path = public stable as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode ver isso'; end if;
  return (select json_build_object('ligado', ligado, 'clientes', (select count(distinct cliente_id) from aparelhos)) from avisos_config where id = 1);
end $$;

-- as chaves são criadas uma vez só: trocar faria todos os celulares pararem de receber
create or replace function public.avisos_ligar(p_ligado boolean, p_publica text default null, p_privada text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode ligar os avisos'; end if;
  if p_ligado and (select privada is null from avisos_config where id = 1) then
    if coalesce(length(p_publica), 0) <> 87 or coalesce(length(p_privada), 0) <> 43 then raise exception 'Não deu para criar a chave dos avisos. Tente de novo'; end if;
    update avisos_config set publica = p_publica, privada = p_privada where id = 1;
  end if;
  update avisos_config set ligado = coalesce(p_ligado, false) where id = 1;
  delete from avisos_fila where true;
end $$;

revoke execute on function public.avisos_enviar(jsonb), public.avisos_da_fila() from public, anon, authenticated;
revoke execute on function public.avisos_chave(), public.avisos_salvar(text, text, text), public.avisos_tirar(text),
  public.avisos_painel(), public.avisos_ligar(boolean, text, text) from public, anon;
grant execute on function public.avisos_chave(), public.avisos_salvar(text, text, text), public.avisos_tirar(text),
  public.avisos_painel(), public.avisos_ligar(boolean, text, text) to authenticated;

notify pgrst, 'reload schema';
