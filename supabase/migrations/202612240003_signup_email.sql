alter table public.network_email_jobs drop constraint network_email_jobs_kind_check,
 add constraint network_email_jobs_kind_check check(kind in ('mention','wall_post','wall_comment','comment','reply','direct','group','onboarding','signup'));
create function public.enqueue_signup_email() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.network_email_jobs(recipient_id,actor_id,kind,source_key,due_at)
 values(new.recipient_id,new.actor_id,'signup','signup:'||new.id,now())
 on conflict(recipient_id,source_key) do nothing;
 return new;
end;$$;
revoke all on function public.enqueue_signup_email() from public,anon,authenticated;
create trigger signup_email after insert on public.network_signup_notifications for each row execute function public.enqueue_signup_email();
