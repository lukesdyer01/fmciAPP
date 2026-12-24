alter table public.network_email_jobs
  drop constraint network_email_jobs_kind_check,
  add constraint network_email_jobs_kind_check check (
    kind in ('mention','wall_post','wall_comment','comment','reply','direct','group','onboarding')
  );

-- Only create due jobs. The worker expires jobs 23 hours after insertion.
create function public.enqueue_onboarding_reminders() returns void
language sql security definer set search_path = '' as $$
  insert into public.network_email_jobs(recipient_id, actor_id, kind, source_key, due_at)
  select u.id, u.id, 'onboarding', case when initial.id is null then 'onboarding:initial' else 'onboarding:followup' end, now()
  from auth.users u
  left join public.network_email_preferences p on p.user_id = u.id
  left join public.network_email_jobs initial
    on initial.recipient_id = u.id and initial.source_key = 'onboarding:initial'
  where u.email_confirmed_at <= now() - interval '5 minutes'
    -- The worker records the actual send time in due_at on success.
    and (initial.id is null or (initial.state = 'sent' and initial.due_at <= now() - interval '24 hours'))
    and u.email is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
    and (u.banned_until is null or u.banned_until <= now())
    and u.raw_user_meta_data->>'status' is distinct from 'suspended'
    and u.raw_user_meta_data->'onboarding_complete' = 'false'::jsonb
    and (u.raw_user_meta_data->'age13_confirmed' = 'true'::jsonb
      or u.raw_user_meta_data->'age18_confirmed' = 'true'::jsonb)
    and coalesce(p.enabled,true)
    and exists (select from public.kv_store_5bb4c08d
      where key = 'notification_email_enabled' and value = 'true'::jsonb)
  on conflict (recipient_id, source_key) do nothing;
$$;
revoke all on function public.enqueue_onboarding_reminders() from public, anon, authenticated;
-- Queue before dispatch so both run on the same minute tick.
select cron.alter_job(job_id := jobid, command := 'select public.enqueue_onboarding_reminders(); select public.run_network_email_notifications();')
from cron.job where jobname = 'fmci-notification-emails';
