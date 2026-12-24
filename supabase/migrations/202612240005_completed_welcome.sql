alter table public.network_email_jobs drop constraint network_email_jobs_kind_check,
 add constraint network_email_jobs_kind_check check(kind in ('mention','wall_post','wall_comment','comment','reply','direct','group','onboarding','signup','performance','welcome'));

create function public.enqueue_completed_member_welcome() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.raw_user_meta_data->'onboarding_complete'='true'::jsonb
    and (tg_op='INSERT' or old.raw_user_meta_data->'onboarding_complete' is distinct from 'true'::jsonb) then
   insert into public.network_email_jobs(recipient_id,actor_id,kind,source_key,due_at)
   values(new.id,new.id,'welcome','welcome:completed',now())
   on conflict(recipient_id,source_key) do nothing;
 end if;
 return new;
end;$$;
revoke all on function public.enqueue_completed_member_welcome() from public,anon,authenticated;
create trigger completed_member_welcome
after insert or update of raw_user_meta_data on auth.users
for each row execute function public.enqueue_completed_member_welcome();
