-- Shared, project-scoped agent memory.
-- Keep this table private: only the trusted Agenmotor backend may use its service-role key.
create table if not exists public.agent_memory (
  id uuid primary key default gen_random_uuid(),
  project_id text not null,
  agent_id text not null,
  kind text not null check (kind in ('fact','decision','procedure','task','artifact','summary','observation')),
  memory_key text not null,
  content text not null,
  source text not null,
  confidence double precision not null default 1 check (confidence >= 0 and confidence <= 1),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  unique (project_id, memory_key)
);

create index if not exists agent_memory_project_created_idx
  on public.agent_memory (project_id, created_at desc);
create index if not exists agent_memory_project_kind_idx
  on public.agent_memory (project_id, kind);
create index if not exists agent_memory_search_idx
  on public.agent_memory using gin (to_tsvector('simple', coalesce(memory_key, '') || ' ' || coalesce(content, '')));

alter table public.agent_memory enable row level security;

-- No anon/authenticated policies are intentionally created.
-- Backend access uses the service-role key, which bypasses RLS; keep it server-side only.

create or replace function public.search_agent_memory(
  p_project_id text,
  p_query text default '',
  p_limit integer default 20
)
returns setof public.agent_memory
language sql
stable
security invoker
set search_path = public
as $$
  select m.*
  from public.agent_memory m
  where m.project_id = p_project_id
    and (m.expires_at is null or m.expires_at > now())
    and (
      nullif(trim(p_query), '') is null
      or to_tsvector('simple', coalesce(m.memory_key, '') || ' ' || coalesce(m.content, ''))
         @@ websearch_to_tsquery('simple', left(p_query, 500))
    )
  order by
    case when nullif(trim(p_query), '') is null then 0
         else ts_rank(
           to_tsvector('simple', coalesce(m.memory_key, '') || ' ' || coalesce(m.content, '')),
           websearch_to_tsquery('simple', left(p_query, 500))
         )
    end desc,
    m.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

revoke all on public.agent_memory from anon, authenticated;
revoke all on function public.search_agent_memory(text, text, integer) from public, anon, authenticated;
grant select, insert, update, delete on public.agent_memory to service_role;
grant execute on function public.search_agent_memory(text, text, integer) to service_role;
