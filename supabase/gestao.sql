-- ===== Estoque, procedimentos e finanças (só o barbeiro vê) =====
-- Rode no Supabase > SQL Editor DEPOIS do ficha.sql. Só acrescenta e pode rodar mais de uma vez.
-- Nenhum cliente enxerga custo, foto, estoque ou dinheiro: a trava fica aqui no banco, não só na tela.

do $$ begin
  if to_regprocedure('public.valor_do_uso(text, text)') is null or to_regclass('public.pagamentos') is null then
    raise exception 'Rode primeiro o clientes.sql e o ficha.sql, e depois este arquivo.';
  end if;
end $$;

-- ----- regras da sugestão de preço (uma linha só, mudadas no painel) -----
create table if not exists public.gestao_config (
  id int primary key default 1 check (id = 1),
  margem numeric(5,1) not null default 80 check (margem between 0 and 500),        -- ganho sobre o custo do produto, em %
  desconto numeric(4,1) not null default 10 check (desconto between 0 and 90),     -- desconto do assinante, em %
  taxa numeric(4,1) not null default 0 check (taxa between 0 and 30),              -- maquininha ou link, em %. 0 = repassa ao cliente
  valor_hora numeric(8,2) not null default 80 check (valor_hora between 0 and 2000) -- corte de R$ 40 em 30 min = R$ 80 a hora
);
insert into public.gestao_config (id) values (1) on conflict do nothing;

-- ----- produtos -----
create table if not exists public.produtos (
  id bigint generated always as identity primary key,
  nome text not null check (length(trim(nome)) between 1 and 80),
  vende boolean not null default true,                  -- falso = só para usar na barbearia
  foto text,                                            -- caminho no depósito "produtos"
  quantidade numeric(14,6) not null default 0 check (quantidade >= 0),   -- pode ser quebrada: meio pote
  minimo numeric(8,2) not null default 1 check (minimo >= 0),            -- avisa quando chegar aqui
  custo numeric(12,4) not null default 0 check (custo >= 0),             -- custo médio de cada unidade
  preco numeric(8,2) check (preco >= 0),
  preco_assinante numeric(8,2) check (preco_assinante >= 0),
  preco_mercado numeric(8,2) check (preco_mercado > 0), -- quanto se cobra por aí (opcional)
  custo_no_preco numeric(12,4),                         -- o custo de quando o preço foi definido
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create or replace function public.produto_preco() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.preco is distinct from old.preco or new.custo_no_preco is null then new.custo_no_preco := new.custo; end if;
  return new;
end $$;
drop trigger if exists produto_preco on public.produtos;
create trigger produto_preco before insert or update on public.produtos for each row execute function public.produto_preco();

-- ----- procedimentos químicos -----
create table if not exists public.procedimentos (
  id bigint generated always as identity primary key,
  nome text not null check (length(trim(nome)) between 1 and 80),
  minutos int not null check (minutos between 5 and 600),                -- tempo de cadeira
  outros numeric(8,2) not null default 0 check (outros >= 0),            -- luva, touca, descartável
  preco numeric(8,2) check (preco >= 0),
  preco_assinante numeric(8,2) check (preco_assinante >= 0),
  preco_mercado numeric(8,2) check (preco_mercado > 0),
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create table if not exists public.procedimento_itens (
  procedimento_id bigint not null references public.procedimentos on delete cascade,
  produto_id bigint not null references public.produtos on delete restrict,
  rende numeric(8,2) not null check (rende > 0),                         -- quantos atendimentos uma unidade faz
  primary key (procedimento_id, produto_id)
);

-- ----- tudo o que mexe no estoque -----
create table if not exists public.estoque_mov (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('compra','inicial','venda','procedimento','uso','perda')),
  produto_id bigint references public.produtos on delete restrict,
  procedimento_id bigint references public.procedimentos on delete restrict,
  pai bigint references public.estoque_mov on delete cascade,            -- uso de produto dentro de um procedimento
  quantidade numeric(14,6) not null default 0,                           -- + entrou, - saiu
  valor numeric(10,2) not null default 0 check (valor >= 0),             -- dinheiro que entrou ou saiu do caixa
  custo numeric(12,4) not null default 0,                                -- custo do que saiu, para saber o ganho
  custo_antes numeric(12,4),
  dia date not null,
  cliente_id uuid references public.clientes on delete set null,
  nota text check (length(nota) <= 120),
  criado_em timestamptz not null default now()
);
create index if not exists estoque_mov_produto on public.estoque_mov (produto_id, id desc);
create index if not exists estoque_mov_dia on public.estoque_mov (dia);

-- ----- entradas e saídas lançadas à mão -----
create table if not exists public.lancamentos (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('entrada','saida')),
  categoria text not null check (length(trim(categoria)) between 1 and 40),
  descricao text not null check (length(trim(descricao)) between 1 and 120),
  valor numeric(10,2) not null check (valor > 0),
  dia date not null check (dia >= date '2015-01-01'),
  criado_em timestamptz not null default now()
);

-- ----- trava: só o admin lê e muda. Quantidade e custo só mudam pelas funções abaixo -----
do $$ declare t text; begin
  foreach t in array array['gestao_config','produtos','procedimentos','procedimento_itens','estoque_mov','lancamentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so admin" on public.%I', t);
    execute format('create policy "so admin" on public.%I for all to authenticated using (public.eh_admin()) with check (public.eh_admin())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant update (margem, desconto, taxa, valor_hora) on public.gestao_config to authenticated;
grant update (nome, vende, foto, minimo, preco, preco_assinante, preco_mercado, ativo) on public.produtos to authenticated;
grant update (ativo) on public.procedimentos to authenticated;
grant insert (tipo, categoria, descricao, valor, dia), delete on public.lancamentos to authenticated;

create or replace function public.gestao_confere(p_dia date) returns void
language plpgsql security definer set search_path = public stable as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode fazer isso'; end if;
  if p_dia is null or p_dia < date '2015-01-01' or p_dia > (now() at time zone 'America/Recife')::date then raise exception 'Confira a data: não pode ser no futuro'; end if;
end $$;

-- o lançamento à mão também não aceita data futura
create or replace function public.lancamento_dia() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.dia > (now() at time zone 'America/Recife')::date then raise exception 'A data não pode ser no futuro'; end if;
  return new;
end $$;
drop trigger if exists lancamento_dia on public.lancamentos;
create trigger lancamento_dia before insert on public.lancamentos for each row execute function public.lancamento_dia();

-- comprou: soma no estoque, refaz o custo médio e, se for compra, sai do caixa
create or replace function public.estoque_comprar(p_produto bigint, p_quantidade numeric, p_total numeric, p_dia date, p_no_caixa boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare g produtos;
begin
  perform gestao_confere(p_dia);
  if p_quantidade is null or p_quantidade <= 0 or p_total is null or p_total < 0 then raise exception 'Confira a quantidade e o valor pago'; end if;
  select * into g from produtos where id = p_produto for update;
  if not found then raise exception 'Este produto não existe mais'; end if;
  update produtos set custo = (g.quantidade * g.custo + p_total) / (g.quantidade + p_quantidade), quantidade = g.quantidade + p_quantidade where id = p_produto;
  insert into estoque_mov (tipo, produto_id, quantidade, valor, custo, custo_antes, dia)
  values (case when p_no_caixa then 'compra' else 'inicial' end, p_produto, p_quantidade, case when p_no_caixa then p_total else 0 end, p_total, g.custo, p_dia);
end $$;

create or replace function public.produto_criar(p jsonb, p_quantidade numeric, p_total numeric, p_dia date, p_no_caixa boolean) returns bigint
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  perform gestao_confere(p_dia);
  insert into produtos (nome, vende, foto, minimo, preco, preco_assinante, preco_mercado)
  values (trim(p->>'nome'), coalesce((p->>'vende')::boolean, true), p->>'foto', coalesce((p->>'minimo')::numeric, 1),
          (p->>'preco')::numeric, (p->>'preco_assinante')::numeric, (p->>'preco_mercado')::numeric)
  returning id into n;
  if p_quantidade > 0 then
    perform estoque_comprar(n, p_quantidade, p_total, p_dia, p_no_caixa);
    update produtos set custo_no_preco = custo where id = n;
  end if;
  return n;
end $$;

-- vendeu (entra no caixa) ou perdeu / usou fora de procedimento (não entra)
create or replace function public.estoque_baixar(p_produto bigint, p_tipo text, p_quantidade numeric, p_valor numeric, p_dia date, p_cliente uuid default null, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare g produtos;
begin
  perform gestao_confere(p_dia);
  if p_tipo is null or p_tipo not in ('venda','perda') then raise exception 'Escolha o que aconteceu'; end if;
  if p_quantidade is null or p_quantidade <= 0 then raise exception 'Confira a quantidade'; end if;
  if p_tipo = 'venda' and (p_valor is null or p_valor < 0) then raise exception 'Confira o valor recebido'; end if;
  select * into g from produtos where id = p_produto for update;
  if not found then raise exception 'Este produto não existe mais'; end if;
  if p_quantidade > g.quantidade then raise exception 'Só há % em estoque', to_char(g.quantidade, 'FM999990.##'); end if;
  update produtos set quantidade = quantidade - p_quantidade where id = p_produto;
  insert into estoque_mov (tipo, produto_id, quantidade, valor, custo, dia, cliente_id, nota)
  values (p_tipo, p_produto, -p_quantidade, case when p_tipo = 'venda' then p_valor else 0 end, round(p_quantidade * g.custo, 4), p_dia, p_cliente, nullif(trim(p_nota), ''));
end $$;

create or replace function public.procedimento_salvar(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare n bigint := (p->>'id')::bigint;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode fazer isso'; end if;
  if n is null then
    insert into procedimentos (nome, minutos, outros, preco, preco_assinante, preco_mercado)
    values (trim(p->>'nome'), (p->>'minutos')::int, coalesce((p->>'outros')::numeric, 0), (p->>'preco')::numeric, (p->>'preco_assinante')::numeric, (p->>'preco_mercado')::numeric)
    returning id into n;
  else
    update procedimentos set nome = trim(p->>'nome'), minutos = (p->>'minutos')::int, outros = coalesce((p->>'outros')::numeric, 0),
      preco = (p->>'preco')::numeric, preco_assinante = (p->>'preco_assinante')::numeric, preco_mercado = (p->>'preco_mercado')::numeric where id = n;
    if not found then raise exception 'Este procedimento não existe mais'; end if;
    delete from procedimento_itens where procedimento_id = n;
  end if;
  insert into procedimento_itens (procedimento_id, produto_id, rende)
  select n, (i->>'produto_id')::bigint, (i->>'rende')::numeric from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) i;
  return n;
end $$;

-- fez o procedimento: o dinheiro entra e cada produto perde a parte usada.
-- Se o pote rendeu mais do que o previsto, o estoque para em zero e o atendimento é registrado do mesmo jeito.
create or replace function public.procedimento_fazer(p_procedimento bigint, p_valor numeric, p_dia date, p_cliente uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare q procedimentos; r record; m bigint; usa numeric; gasto numeric := 0;
begin
  perform gestao_confere(p_dia);
  if p_valor is null or p_valor < 0 then raise exception 'Confira o valor recebido'; end if;
  select * into q from procedimentos where id = p_procedimento;
  if not found then raise exception 'Este procedimento não existe mais'; end if;
  insert into estoque_mov (tipo, procedimento_id, valor, dia, cliente_id) values ('procedimento', q.id, p_valor, p_dia, p_cliente) returning id into m;
  for r in select g.id, g.quantidade, g.custo, i.rende from procedimento_itens i join produtos g on g.id = i.produto_id
           where i.procedimento_id = q.id order by g.id for update of g loop
    usa := round(1 / r.rende, 6);
    gasto := gasto + usa * r.custo;
    usa := least(usa, r.quantidade);
    update produtos set quantidade = case when quantidade - usa < 0.001 then 0 else quantidade - usa end where id = r.id;
    insert into estoque_mov (tipo, produto_id, pai, quantidade, custo, dia) values ('uso', r.id, m, -usa, round(usa * r.custo, 4), p_dia);
  end loop;
  update estoque_mov set custo = round(gasto + q.outros, 4) where id = m;
end $$;

-- desfaz um registro errado e devolve o estoque
create or replace function public.estoque_desfazer(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m estoque_mov; g produtos; r record; resta numeric;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode fazer isso'; end if;
  select * into m from estoque_mov where id = p_id and pai is null for update;
  if not found then return; end if;                      -- já desfeito (toque duplo)
  if m.tipo in ('compra','inicial') then
    select * into g from produtos where id = m.produto_id for update;
    resta := g.quantidade - m.quantidade;
    if resta < 0 then raise exception 'Parte desta compra já foi vendida ou usada. Desfaça as vendas primeiro'; end if;
    update produtos set quantidade = resta,
      custo = case when resta > 0 then greatest(0, (g.quantidade * g.custo - m.custo) / resta) else coalesce(m.custo_antes, 0) end where id = g.id;
  else
    for r in select produto_id, quantidade from estoque_mov where (id = p_id or pai = p_id) and produto_id is not null order by produto_id loop
      update produtos set quantidade = quantidade - r.quantidade where id = r.produto_id;   -- quantidade da baixa é negativa
    end loop;
  end if;
  delete from estoque_mov where id = p_id;
end $$;

-- tira da lista. Com histórico fica guardado, para não estragar as contas; sem histórico, apaga
create or replace function public.gestao_tirar(p_que text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode fazer isso'; end if;
  if p_que = 'produto' then
    if exists (select 1 from estoque_mov where produto_id = p_id) or exists (select 1 from procedimento_itens where produto_id = p_id)
      then update produtos set ativo = false where id = p_id; else delete from produtos where id = p_id; end if;
  elsif p_que = 'procedimento' then
    if exists (select 1 from estoque_mov where procedimento_id = p_id)
      then update procedimentos set ativo = false where id = p_id; else delete from procedimentos where id = p_id; end if;
  end if;
end $$;

-- ===== Finanças: cada dinheiro conta uma vez só =====
--  serviço avulso   = usos.valor da visita (o "pagar pelo site" da mesma visita NÃO soma de novo)
--  sem cadastro     = quem foi atendido pela fila só com o nome
--  mensalidade      = pagamentos marcados em "Recebi" (uso do plano e prêmio do cartão valem zero)
--  pago adiantado   = pagou avulso pelo site e ainda não tem a visita registrada
--  estoque          = compras saem; vendas e procedimentos entram
--  à mão            = lancamentos
create or replace function public.financas_mov() returns table (dia date, tipo text, categoria text, descricao text, valor numeric, origem text, ref bigint)
language sql security definer set search_path = public stable as $$
  select ((u.data at time zone 'America/Recife') - interval '4 hours')::date, 'entrada', 'Serviços avulsos',
         c.nome || ': ' || regexp_replace(u.servico, ' \(R\$ [\d.,]+\)$', ''), u.valor, 'visita', u.id
    from usos u join clientes c on c.id = u.cliente_id where u.tipo = 'avulso' and u.valor > 0
  union all
  select p.dia, 'entrada', 'Serviços avulsos', coalesce(p.nome, 'Sem cadastro') || ': ' || coalesce(p.descricao, case p.servico when 'combo' then 'Corte + barba' when 'barba' then 'Barba' else 'Corte' end),
         coalesce(p.valor, case p.servico when 'combo' then 50 when 'barba' then 25 else 40 end), 'fila', p.id
    from presencas p where p.cliente_id is null and p.status = 'atendido'
  union all
  select coalesce(g.pago_em, ((g.criado_em at time zone 'America/Recife') - interval '4 hours')::date), 'entrada',
         case when g.plano then 'Mensalidades' else 'Serviços avulsos' end,
         c.nome || case when g.plano then ': mensalidade' else ': pagou adiantado pelo site' end, g.valor, 'pagamento', g.id
    from (select x.*, x.tipo like 'plano%' as plano,
            row_number() over (partition by x.cliente_id, x.tipo like 'plano%' order by coalesce(x.pago_em, x.criado_em::date) desc, x.id desc) as n,
            count(*) over (partition by x.cliente_id, x.tipo like 'plano%') as pagos
          from pagamentos x where x.status = 'pago') g
    join clientes c on c.id = g.cliente_id
    where g.plano or g.n <= g.pagos - (select count(*) from usos u where u.cliente_id = g.cliente_id and u.tipo = 'avulso')
  union all
  select m.dia, case m.tipo when 'compra' then 'saida' else 'entrada' end,
         case m.tipo when 'compra' then 'Compra de produtos' when 'venda' then 'Venda de produtos' else 'Procedimentos' end,
         coalesce(d.nome, q.nome) || case when m.tipo = 'compra' or abs(m.quantidade) > 1 then ' (' || to_char(abs(m.quantidade), 'FM999990.##') || ')' else '' end || coalesce(': ' || c.nome, ''),
         m.valor, 'estoque', m.id
    from estoque_mov m left join produtos d on d.id = m.produto_id left join procedimentos q on q.id = m.procedimento_id left join clientes c on c.id = m.cliente_id
    where m.valor > 0
  union all
  select l.dia, l.tipo, l.categoria, l.descricao, l.valor, 'mao', l.id from lancamentos l
$$;

-- o mês escolhido, os 6 meses do gráfico e o total em caixa. Vem numa resposta só, sem limite de linhas
create or replace function public.financas(p_mes date, p_fim date) returns json
language plpgsql security definer set search_path = public stable as $$
declare r json; m date := date_trunc('month', p_mes)::date; f date := date_trunc('month', p_fim)::date;
begin
  if not eh_admin() then raise exception 'Só o barbeiro pode ver as finanças'; end if;
  with t as materialized (select * from financas_mov())
  select json_build_object(
    'mov', coalesce((select json_agg(x order by x.dia desc, x.origem, x.ref desc) from t x where x.dia >= m and x.dia < m + interval '1 month'), '[]'::json),
    'meses', (select json_agg(json_build_object('mes', to_char(s, 'YYYY-MM'),
        'entrou', (select coalesce(sum(valor), 0) from t where tipo = 'entrada' and dia >= s and dia < s + interval '1 month'),
        'saiu', (select coalesce(sum(valor), 0) from t where tipo = 'saida' and dia >= s and dia < s + interval '1 month')) order by s)
      from generate_series(f - interval '5 months', f, interval '1 month') s),
    'caixa', (select coalesce(sum(case tipo when 'entrada' then valor else -valor end), 0) from t),
    'desde', (select min(dia) from t)
  ) into r;
  return r;
end $$;

revoke execute on function public.gestao_confere(date), public.lancamento_dia(), public.produto_preco(), public.financas_mov() from public, anon, authenticated;
revoke execute on function public.estoque_comprar(bigint, numeric, numeric, date, boolean), public.produto_criar(jsonb, numeric, numeric, date, boolean),
  public.estoque_baixar(bigint, text, numeric, numeric, date, uuid, text), public.procedimento_salvar(jsonb), public.procedimento_fazer(bigint, numeric, date, uuid),
  public.estoque_desfazer(bigint), public.gestao_tirar(text, bigint), public.financas(date, date) from public, anon;
grant execute on function public.estoque_comprar(bigint, numeric, numeric, date, boolean), public.produto_criar(jsonb, numeric, numeric, date, boolean),
  public.estoque_baixar(bigint, text, numeric, numeric, date, uuid, text), public.procedimento_salvar(jsonb), public.procedimento_fazer(bigint, numeric, date, uuid),
  public.estoque_desfazer(bigint), public.gestao_tirar(text, bigint), public.financas(date, date) to authenticated;

-- ===== Fotos: depósito fechado no Supabase (1 GB no plano gratuito) =====
-- O painel diminui a foto antes de enviar, para cerca de 100 KB. Só o admin envia, vê e apaga.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('produtos', 'produtos', false, 2097152, '{image/jpeg}')
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "fotos dos produtos so admin" on storage.objects;
create policy "fotos dos produtos so admin" on storage.objects
  for all to authenticated using (bucket_id = 'produtos' and public.eh_admin()) with check (bucket_id = 'produtos' and public.eh_admin());

notify pgrst, 'reload schema';
