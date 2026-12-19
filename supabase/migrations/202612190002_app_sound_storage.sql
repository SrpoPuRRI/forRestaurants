insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'app-sounds',
  'app-sounds',
  true,
  65536,
  array['audio/wav']::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
