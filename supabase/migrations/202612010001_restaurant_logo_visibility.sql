alter table public.restaurants
  add column if not exists logo_enabled boolean not null default true;

comment on column public.restaurants.logo_enabled is
  'Controls whether the restaurant logo is displayed in the POS. Disabling it preserves logo_path and the stored asset.';
