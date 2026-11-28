-- Preserve legacy 18+ attestations while recording new 13+ attestations separately.
create function public.guard_minimum_age_confirmation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare confirmed boolean; stamp jsonb;
begin
  confirmed := new.raw_user_meta_data->'age13_confirmed' = 'true'::jsonb;
  if tg_op = 'UPDATE' and old.raw_user_meta_data->'age13_confirmed' = 'true'::jsonb then
    confirmed := true;
    stamp := old.raw_user_meta_data->'age13_confirmed_at';
  end if;
  new.raw_user_meta_data := coalesce(new.raw_user_meta_data,'{}'::jsonb) || jsonb_build_object('age13_confirmed',coalesce(confirmed,false));
  if confirmed then
    new.raw_user_meta_data := new.raw_user_meta_data || jsonb_build_object('age13_confirmed_at',coalesce(stamp,to_jsonb(now())));
  else
    new.raw_user_meta_data := new.raw_user_meta_data - 'age13_confirmed_at';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_minimum_age_confirmation() from public, anon, authenticated;
create trigger guard_minimum_age_confirmation before insert or update of raw_user_meta_data on auth.users
for each row execute function public.guard_minimum_age_confirmation();

create or replace function public.story_member_summaries(p_ids uuid[])
returns table(id uuid, user_metadata jsonb)
language sql security definer set search_path='' as $$
 select u.id,jsonb_build_object('full_name',coalesce(u.raw_user_meta_data->>'full_name','FMCI member'),
 'avatar_url',coalesce(u.raw_user_meta_data->>'avatar_url',u.raw_user_meta_data->>'avatarUrl',''))
 from auth.users u where u.id=any(p_ids)
 and (u.raw_user_meta_data->'age13_confirmed'='true'::jsonb
      or u.raw_user_meta_data->'age18_confirmed'='true'::jsonb)
 and coalesce(u.raw_user_meta_data->'onboarding_complete','true'::jsonb) != 'false'::jsonb
 and coalesce(u.raw_app_meta_data->>'status','active') != 'suspended'
 and (u.banned_until is null or u.banned_until <= now());
$$;
