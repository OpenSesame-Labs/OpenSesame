-- Install once in a dedicated US East Supabase project with Cron enabled.
begin;
create schema relay;
revoke all on schema relay from public, anon, authenticated;
create table relay.credentials (
  purpose text primary key check (purpose in ('read','write')),
  digest text unique not null check (digest ~ '^[a-f0-9]{64}$')
);
create table relay.sessions (
  id uuid primary key,
  started timestamptz not null,
  is_report boolean not null
);
create table relay.events (
  id uuid references relay.sessions on delete cascade,
  seq integer check (seq between 0 and 499),
  ciphertext text not null check (length(ciphertext) between 40 and 800),
  primary key (id,seq)
);
create table relay.buckets (
  bucket text primary key,
  hits integer not null,
  expires timestamptz not null
);
create function relay.authorize(purpose text) returns void
language plpgsql set search_path = '' as $$
declare
  token text := current_setting('request.headers',true)::jsonb ->> 'x-relay-token';
begin
  if not exists (
    select 1 from relay.credentials c where c.purpose=$1
      and c.digest=encode(sha256(convert_to(token,'UTF8')),'hex')
  ) then raise insufficient_privilege; end if;
end $$;

create function relay.bump(k text, lifetime interval) returns integer
language sql set search_path = '' as $$
  insert into relay.buckets values(k,1,now()+lifetime)
  on conflict(bucket) do update set hits=relay.buckets.hits+1
  returning hits
$$;

create function relay.purge() returns void
language sql set search_path = '' as $$
  delete from relay.sessions where started <= now()-interval '30 minutes';
  delete from relay.buckets where expires <= now()
$$;

create function public.relay_write(sid uuid, seq_no int, payload text, rate text, quota text, independent boolean)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform relay.authorize('write');
  -- Serialize admission to enforce the global cap even on simultaneous starts.
  perform pg_advisory_xact_lock(172730);
  if relay.bump('rate:'||rate,interval '1 minute')>180 then return 429; end if;
  delete from relay.sessions where id=sid and started<=now()-interval '30 minutes';
  if not exists(select 1 from relay.sessions where id=sid) then
    if (select count(*) from relay.sessions where started>now()-interval '30 minutes')>=200 then return 429; end if;
    if independent then
      if (select count(*) from relay.sessions where is_report
          and started>now()-interval '30 minutes')>=100 then return 429; end if;
      if relay.bump('reports:'||quota,interval '30 minutes')>60 then return 429; end if;
    elsif relay.bump('sessions:'||quota,interval '30 minutes')>10 then
      return 429;
    end if;
    insert into relay.sessions values(sid,now(),independent);
  end if;
  insert into relay.events values(sid,seq_no,payload) on conflict do nothing;
  if not found then return 409; end if;
  return 204;
end $$;

create function public.relay_list(window_minutes int, max_rows int)
returns table(id uuid,start bigint) language plpgsql security definer set search_path = '' as $$
begin
  perform relay.authorize('read');
  return query select s.id, floor(extract(epoch from s.started)*1000)::bigint
    from relay.sessions s
    where s.started>now()-make_interval(mins=>least(window_minutes,30))
    order by s.started desc limit least(max_rows,200);
end $$;

create function public.relay_read(sid uuid)
returns setof text language plpgsql security definer set search_path = '' as $$
begin
  perform relay.authorize('read');
  return query select e.ciphertext from relay.events e join relay.sessions s using(id)
    where s.id=sid and s.started>now()-interval '30 minutes' order by e.seq;
end $$;

revoke all on function public.relay_write, public.relay_read, public.relay_list from public, authenticated, anon;
grant execute on function public.relay_write, public.relay_read, public.relay_list to anon;
-- Reads enforce the cutoff even if the scheduled purge is delayed.
select cron.schedule('relay-expiry','30 seconds','select relay.purge()');
commit;
