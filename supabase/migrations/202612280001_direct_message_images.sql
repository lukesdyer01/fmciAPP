insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('messages', 'messages', false, 500000, array['image/jpeg'])
on conflict (id) do update
set public = false, file_size_limit = 500000, allowed_mime_types = array['image/jpeg'];
