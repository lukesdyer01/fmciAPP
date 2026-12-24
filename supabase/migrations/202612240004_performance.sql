create table public.perf_samples(
 at timestamptz not null default now(), metric text not null, area text not null,
 platform text not null,value double precision not null, release text);
create index perf_time on public.perf_samples(at);
create index perf_metric on public.perf_samples(metric,at);
create table public.perf_history(bucket timestamptz,grain text,metric text,area text,platform text,
 n bigint,mean float,p75 float,p95 float,primary key(bucket,grain,metric,area,platform));
create table public.perf_incidents(id uuid primary key default gen_random_uuid(),metric text not null,
 opened timestamptz default now(),closed timestamptz,detail text,healthy int default 0);
create unique index perf_open on public.perf_incidents(metric) where closed is null;
create table public.perf_limits(metric text primary key,warning float,critical float,check(warning>0 and critical>warning));
insert into public.perf_limits values ('LCP',2500,4000),('INP',200,500),('CLS',0.1,0.25),('TTFB',800,1800),('api',1000,3000),('errors',1,5),('ready',2000,4000),('storageMB',750,900),('dbMB',375,450),('cpu',70,90),('downtime',0.1,1);
alter table public.perf_samples enable row level security;
alter table public.perf_history enable row level security;
alter table public.perf_limits enable row level security;
alter table public.perf_incidents enable row level security;
revoke all on public.perf_samples,public.perf_history,public.perf_limits,public.perf_incidents from public,anon,authenticated;
grant all on public.perf_samples,public.perf_history,public.perf_limits,public.perf_incidents to service_role;
alter table public.network_email_jobs add column performance_message text,
 drop constraint network_email_jobs_kind_check,add constraint network_email_jobs_kind_check check(kind in ('mention','wall_post','wall_comment','comment','reply','direct','group','onboarding','signup','performance'));

create function public.perf_mail(k text,msg text) returns void language sql set search_path='' as $$
 insert into public.network_email_jobs(recipient_id,actor_id,kind,source_key,due_at,performance_message)
 select id,id,'performance','performance:'||k,now(),msg from auth.users
 where raw_app_meta_data->>'role'='superadmin' and email_confirmed_at is not null
 on conflict(recipient_id,source_key) do nothing;
$$;
create function public.perf_check(k text,bad boolean,msg text) returns void language plpgsql set search_path='' as $$
declare item public.perf_incidents;
begin
 if bad is null then return; end if;
 if bad then
 insert into public.perf_incidents(metric,detail) values(k,msg) on conflict do nothing returning * into item;
 if found then perform public.perf_mail(item.id::text,'Alert — '||msg);
 else update public.perf_incidents set healthy=0 where metric=k and closed is null; end if;
 else
 update public.perf_incidents set healthy=healthy+1,closed=case when healthy>=1 then now() end
 where metric=k and closed is null returning * into item;
 if item.closed is not null then perform public.perf_mail('closed:'||item.id,'Recovered — '||k||' after '||round(extract(epoch from now()-item.opened)/60)||' minutes'); end if;
 end if;
end;$$;

create function public.perf_stats(lo timestamptz,hi timestamptz,device text default '') returns table(metric text,area text,n bigint,mean float,p75 float,p95 float)
language sql stable set search_path='' as $$
 select s.metric,coalesce(s.area,'all'),count(*),avg(s.value),percentile_disc(.75) within group(order by s.value),percentile_disc(.95) within group(order by s.value)
 from public.perf_samples s where at>=lo and at<hi and (device='' or platform=device or platform='probe')
 group by grouping sets ((s.metric,s.area),(s.metric))
$$;
create function public.perf_tick() returns void language plpgsql set search_path='' as $$
declare r record; v float; stamp timestamptz; localtime_chi timestamp:=now() at time zone 'America/Chicago'; summary text; baseline float;
begin
 if not pg_try_advisory_xact_lock(hashtext('performance-monitor')) then return;end if;
 insert into public.perf_samples(metric,area,platform,value)
 values('dbMB','database','probe',pg_database_size(current_database())/1048576.0),

 ('connections','database','probe',(select count(*) from pg_stat_activity where datname=current_database()));
 if not exists(select from public.perf_samples where metric='storageMB' and at>now()-interval '1 hour') then
 insert into public.perf_samples(metric,area,platform,value) select 'storageMB','files','probe',coalesce(sum((metadata->>'size')::numeric),0)/1048576 from storage.objects;
 end if;
 for r in select distinct on (s.metric) s.metric,s.value,l.critical from public.perf_samples s join public.perf_limits l using(metric)
 where s.metric in ('dbMB','storageMB') and s.at>=now()-interval '1 minute' order by s.metric,s.at desc loop
 perform public.perf_check(r.metric,r.value>r.critical,r.metric||' is over the configured budget of '||r.critical||' MB');
 end loop;
 select max(at) into stamp from public.perf_samples where metric='website';
 perform public.perf_check('GitHub monitoring',coalesce(stamp,(select min(at) from public.perf_samples))<now()-interval '60 minutes','No external checks received for one hour');
 for r in select * from public.perf_samples where metric in ('website','backend','deployment','cpu') and at>=date_trunc('minute',now())-interval '1 minute' and at<date_trunc('minute',now()) order by at loop
 if r.metric='cpu' then
 perform public.perf_check('cpu',r.value>(select critical from public.perf_limits where metric='cpu'),'Database CPU at '||round(r.value::numeric,1)||'%');
 else perform public.perf_check(r.metric,r.value=0,r.metric||' check failed');end if;
 end loop;
 for r in select s.*,l.critical from public.perf_stats(now()-interval '5 minutes',now()) s join public.perf_limits l using(metric) where s.area='all' and s.n>=20 and s.metric in ('errors','api','ready','LCP','INP','CLS','TTFB') loop
 v:=case when r.metric='errors' then r.mean when r.metric='api' then r.p95 else r.p75 end;
 perform public.perf_check(r.metric,v>r.critical,r.metric||' measured '||round(v::numeric,3)||' above '||r.critical||' across '||r.n||' samples');
 end loop;
 if extract(minute from now())::int%10=0 then
 select max(at) into stamp from public.perf_samples where metric='deployment' and value=1;
 if stamp is not null and exists(select from public.perf_samples where metric='api' and at<stamp-interval '7 days') then
 select percentile_disc(.95) within group(order by value) into baseline from public.perf_samples where metric='api' and at>=stamp-interval '7 days' and at<stamp having count(*)>=20;
 select percentile_disc(.95) within group(order by value) into v from public.perf_samples where metric='api' and at>=greatest(stamp,now()-interval '1 hour') having count(*)>=20;
 perform public.perf_check('Release regression',case when baseline is not null then v>greatest(1000,baseline*1.3) end,'API p95 over 30% slower than the previous seven days');
 end if;
 end if;
 if extract(isodow from localtime_chi)=1 and extract(hour from localtime_chi)=8 and not exists(select from public.network_email_jobs where source_key='performance:weekly:'||localtime_chi::date) then
 select string_agg(s.metric||' '||round((case when s.metric='api' then s.p95 when s.metric in ('website','backend','deployment') then s.mean*100 when s.metric='errors' then s.mean else s.p75 end)::numeric,2)||case when s.metric in ('website','backend','deployment','errors') then '%' else 'ms' end,', ' order by s.metric) into summary from public.perf_stats(now()-interval '7 days',now()) s where s.area='all' and s.metric in ('website','backend','deployment','api','errors','ready','LCP','INP');
 select summary||'. Average CPU '||coalesce(round(avg(value) filter(where metric='cpu')::numeric,1)::text,'unavailable')||'%. Peak database '||round(max(value) filter(where metric='dbMB')::numeric,1)||' MB. Peak file storage '||round(max(value) filter(where metric='storageMB')::numeric,1)||' MB' into summary from public.perf_samples where at>now()-interval '7 days';
 select summary||'. Slowest screen: '||coalesce((select area||' '||round(p75::numeric)||'ms' from public.perf_stats(now()-interval '7 days',now()) where metric='ready' and area<>'all' order by p75 desc limit 1),'no samples')||'. Previous week API p95: '||coalesce((select round(p95::numeric)||'ms' from public.perf_stats(now()-interval '14 days',now()-interval '7 days') where metric='api' and area='all'),'no samples') into summary;
 perform public.perf_mail('weekly:'||localtime_chi::date,'Weekly performance — '||coalesce(summary,'No samples')||'. Incidents: '||(select count(*) from public.perf_incidents where opened>=now()-interval '7 days')||'. Review the slowest features in System Performance.');
 end if;
end;$$;
create function public.perf_rollup() returns void language plpgsql set search_path='' as $$
declare grain_name text;begin
 foreach grain_name in array array['hour','day'] loop
 insert into public.perf_history
 select date_trunc(grain_name,at),grain_name,metric,area,platform,count(*),avg(value),percentile_disc(.75) within group(order by value),percentile_disc(.95) within group(order by value)
 from public.perf_samples where at>=date_trunc('day',now()-interval '1 day')
 group by 1,3,4,5 on conflict(bucket,grain,metric,area,platform) do update set n=excluded.n,mean=excluded.mean,p75=excluded.p75,p95=excluded.p95;
 end loop;
 delete from public.perf_samples where at<now()-interval '30 days';
 delete from public.perf_history where bucket<now()-case when grain='hour' then interval '30 days' else interval '12 months' end;
end;$$;
revoke all on function public.perf_mail(text,text),public.perf_check(text,boolean,text),public.perf_tick(),public.perf_rollup(),public.perf_stats(timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function public.perf_stats(timestamptz,timestamptz,text) to service_role;
select cron.schedule('fmci-perf-tick','* * * * *','select public.perf_tick()');
select cron.schedule('fmci-perf-history','3 * * * *','select public.perf_rollup()');
-- Rate counters expire independently and have no link to individual measurements.
create table public.perf_rates(uid uuid primary key references auth.users on delete cascade,minute timestamptz,n int);
alter table public.perf_rates enable row level security;
revoke all on public.perf_rates from public,anon,authenticated;
grant all on public.perf_rates to service_role;
create function public.perf_ingest(member uuid,batch jsonb) returns void language plpgsql set search_path='' as $$
declare total int;
begin
 insert into public.perf_rates as t values(member,date_trunc('minute',now()),jsonb_array_length(batch))
 on conflict(uid) do update set minute=excluded.minute,n=case when t.minute=excluded.minute then t.n+excluded.n else excluded.n end returning n into total;
 if total<=300 then
 insert into public.perf_samples(metric,area,platform,value) select metric,area,platform,value from jsonb_to_recordset(batch) as b(metric text,area text,platform text,value float);
 end if;
end;$$;
select cron.schedule('perf-counter-cleanup','27 * * * *',$$delete from public.perf_rates where minute<now()-interval '1 hour'$$);
create function public.perf_report(lo timestamptz,hi timestamptz,device text) returns table(metric text,area text,n bigint,mean float,p75 float,p95 float) language plpgsql stable set search_path='' as $$
begin
 if lo>=now()-interval '30 days 1 minute' then return query select * from public.perf_stats(lo,hi,device);
 else
 return query with combined as (
 select h.metric,h.area,h.n,h.mean,h.p75,h.p95 from public.perf_history h where h.grain='day' and h.bucket>=date_trunc('day',lo) and h.bucket<least(date_trunc('day',hi)+interval '1 day',date_trunc('day',now()-interval '29 days')) and (device='' or h.platform in (device,'probe'))
 union all select s.* from public.perf_stats(greatest(date_trunc('day',lo),date_trunc('day',now()-interval '29 days')),hi,device) s where s.area<>'all')
 select h.metric,coalesce(h.area,'all'),sum(h.n)::bigint,sum(h.n*h.mean)/sum(h.n),sum(h.n*h.p75)/sum(h.n),sum(h.n*h.p95)/sum(h.n) from combined h group by grouping sets((h.metric,h.area),(h.metric));
 end if;
end;$$;
create function public.perf_trend(lo timestamptz,device text,unit text) returns table(bucket timestamptz,metric text,mean float) language sql stable set search_path='' as $$
 select h.bucket,h.metric,sum(h.n*h.mean)/sum(h.n) from public.perf_history h where h.bucket>=lo and h.grain=unit and (device='' or h.platform in (device,'probe')) and h.metric in ('api','ready','website','backend','LCP','errors','server','siteTime','backendTime','storageMB') group by 1,2 order by 1;
$$;
revoke all on function public.perf_ingest(uuid,jsonb),public.perf_report(timestamptz,timestamptz,text),public.perf_trend(timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.perf_ingest(uuid,jsonb),public.perf_report(timestamptz,timestamptz,text),public.perf_trend(timestamptz,text,text) to service_role;
