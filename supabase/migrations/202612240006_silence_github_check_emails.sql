create or replace function public.perf_check(k text,bad boolean,msg text) returns void
language plpgsql set search_path='' as $$
declare item public.perf_incidents;
begin
 if bad is null then return; end if;
 if bad then
  insert into public.perf_incidents(metric,detail) values(k,msg)
  on conflict do nothing returning * into item;
  if found then
   if k<>'GitHub monitoring' then
    perform public.perf_mail(item.id::text,'Alert — '||msg);
   end if;
  else
   update public.perf_incidents set healthy=0 where metric=k and closed is null;
  end if;
 else
  update public.perf_incidents
  set healthy=healthy+1,closed=case when healthy>=1 then now() end
  where metric=k and closed is null returning * into item;
  if item.closed is not null and k<>'GitHub monitoring' then
   perform public.perf_mail('closed:'||item.id,'Recovered — '||k||' after '||round(extract(epoch from now()-item.opened)/60)||' minutes');
  end if;
 end if;
end;$$;

update public.network_email_jobs
set state='skipped',lease_until=null,delivery_state='suppressed'
where kind='performance' and state='pending'
 and (performance_message like 'Alert — No external checks received for one hour%'
   or performance_message like 'Recovered — GitHub monitoring after%');
