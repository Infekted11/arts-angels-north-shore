-- Only the server function can access editor data; drafts remain encrypted.
create table public.editor_files (
  path text primary key,
  sha text not null check (sha ~ '^[a-f0-9]{40}$'),
  content text,
  updated_at timestamptz not null default now()
);
alter table public.editor_files enable row level security;
revoke all on public.editor_files from anon, authenticated;
grant all on public.editor_files to service_role;

create table public.editor_login_attempts (
  key text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
alter table public.editor_login_attempts enable row level security;
revoke all on public.editor_login_attempts from anon, authenticated;
grant all on public.editor_login_attempts to service_role;

create function public.editor_login_allowed(attempt_key text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  delete from public.editor_login_attempts where window_start < now() - interval '2 minutes';
  insert into public.editor_login_attempts as a values (attempt_key, date_trunc('minute', now()), 1)
  on conflict (key) do update set
    attempts = case when a.window_start = date_trunc('minute', now()) then a.attempts + 1 else 1 end,
    window_start = date_trunc('minute', now()) returning attempts into n;
  return n <= 5;
end $$;
revoke all on function public.editor_login_allowed(text) from public, anon, authenticated;
grant execute on function public.editor_login_allowed(text) to service_role;

-- Compare every expected revision and apply the whole save in one transaction.
create function public.editor_commit(changes jsonb, expected jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare item jsonb; p text; revision text; results jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(8100372026);
  for p, revision in select key, value #>> '{}' from jsonb_each(expected) loop
    if (select sha from public.editor_files where path = p) is distinct from revision then
      raise exception 'EDITOR_CONFLICT';
    end if;
  end loop;
  for item in select * from jsonb_array_elements(changes) loop
    p := item->>'path';
    if item->>'sha' is null then
      delete from public.editor_files where path = p;
    else
      insert into public.editor_files(path, sha, content) values (p, item->>'sha', item->>'content')
      on conflict(path) do update set sha = excluded.sha, content = excluded.content, updated_at = now();
    end if;
    results := results || jsonb_build_array(jsonb_build_array(p, item->>'sha'));
  end loop;
  return jsonb_build_object('files', results);
end $$;
revoke all on function public.editor_commit(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.editor_commit(jsonb,jsonb) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('editor-assets','editor-assets',false,12582912,array['application/octet-stream']);
