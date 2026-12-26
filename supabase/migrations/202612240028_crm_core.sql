create table if not exists public.crm_customers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  full_name text not null check (btrim(full_name)<>''),
  phone text not null default '',
  email text not null default '',
  birthday date,
  address text not null default '',
  tags text[] not null default '{}',
  notes text not null default '',
  marketing_consent boolean not null default false,
  consent_at timestamptz,
  created_at timestamptz not null default now(),
  unique(id,restaurant_id)
);
alter table public.ephemeral_customers add column if not exists crm_customer_id uuid references public.crm_customers(id);
alter table public.delivery_tasks add column if not exists crm_customer_id uuid references public.crm_customers(id);
create table if not exists public.crm_order_links (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  customer_id uuid not null,
  order_id uuid not null,
  primary key(restaurant_id,order_id),
  foreign key(customer_id,restaurant_id) references public.crm_customers(id,restaurant_id),
  foreign key(order_id,restaurant_id) references public.orders(id,restaurant_id)
);
create table if not exists public.crm_campaign_drafts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null check (btrim(name)<>''),
  segment text not null check (segment in ('all','new','frequent','at_risk','birthday')),
  message text not null default '',
  created_at timestamptz not null default now()
);
create or replace function public.crm_convert_customer(p_ephemeral_id uuid)
returns uuid language plpgsql as $$
declare e public.ephemeral_customers%rowtype; v_customer_id uuid;
begin
  select * into strict e from public.ephemeral_customers where id=p_ephemeral_id for update;
  if e.crm_customer_id is not null then return e.crm_customer_id; end if;
  insert into public.crm_customers(restaurant_id,full_name,phone)
    values(e.restaurant_id,e.full_name,e.phone) returning id into v_customer_id;
  update public.ephemeral_customers set crm_customer_id=v_customer_id where id=e.id;
  update public.delivery_tasks set crm_customer_id=v_customer_id where restaurant_id=e.restaurant_id and customer_id=e.id;
  return v_customer_id;
end;
$$;
