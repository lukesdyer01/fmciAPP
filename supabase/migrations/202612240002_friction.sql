create table public.friction_events (
 id bigint generated always as identity primary key,
 uid uuid references auth.users on delete cascade,
 at timestamptz not null default clock_timestamp(),
 area text not null, action text not null, outcome text not null, platform text not null, ms int not null
);
create index friction_recent on public.friction_events(at desc);
create index friction_member on public.friction_events(uid,at desc);
create table public.friction_reviews (
 id bigint generated always as identity primary key,
 event_id bigint not null references public.friction_events on delete cascade,
 reviewer uuid references auth.users on delete set null,
 status text not null check(status in ('reviewed','resolved')),
 at timestamptz default now()
);
alter table public.friction_reviews enable row level security;
alter table public.friction_events enable row level security;
revoke all on public.friction_reviews,public.friction_events from public,anon,authenticated;
grant all on public.friction_reviews,public.friction_events to service_role;
create function public.record_friction(member uuid, batch jsonb) returns void language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtext(coalesce(member::text,'anonymous-friction')));
 if (select count(*) from public.friction_events where at>now()-interval '1 minute'
   and (uid=member or (uid is null and member is null))) + jsonb_array_length(batch)>120 then return; end if;
 insert into public.friction_events(uid,area,action,outcome,platform,ms)
 select member,area,action,outcome,platform,ms from jsonb_to_recordset(batch) as b(area text,action text,outcome text,platform text,ms int);
end;$$;
revoke all on function public.record_friction(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.record_friction(uuid,jsonb) to service_role;
select cron.schedule('friction-retention','17 * * * *',$$delete from public.friction_events where at<now()-interval '90 days'$$);
