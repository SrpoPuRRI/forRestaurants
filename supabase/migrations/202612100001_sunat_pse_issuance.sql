-- First SUNAT/PSE issuance flow. tefacturo is the first active adapter.
-- Each paid order gets a durable, unique issuance record; retries never create
-- a second record for the same order.

create table if not exists public.restaurant_sunat_settings (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  enabled boolean not null default false,
  provider_key text not null default 'tefacturo'
    check (provider_key in ('tefacturo','nubefact','efact')),
  environment text not null default 'test' check (environment in ('test','live')),
  issuer_ruc text not null default '' check (issuer_ruc = '' or issuer_ruc ~ '^[0-9]{11}$'),
  issuer_legal_name text not null default '',
  issuer_commercial_name text not null default '',
  issuer_email text not null default '',
  issuer_address text not null default '',
  prices_include_igv boolean not null default true,
  default_tax_affectation text not null default 'GRAVADO_OPERACION_ONEROSA'
    check (default_tax_affectation in ('GRAVADO_OPERACION_ONEROSA','EXONERADO_OPERACION_ONEROSA','INAFECTO_OPERACION_ONEROSA')),
  api_email text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (updated_by, restaurant_id)
    references public.accounts(auth_user_id, restaurant_id) on delete set null (updated_by)
);

alter table public.restaurant_sunat_settings enable row level security;
revoke all on public.restaurant_sunat_settings from public, anon;
grant select, insert, update on public.restaurant_sunat_settings to authenticated;
grant select, insert, update on public.restaurant_sunat_settings to service_role;
drop policy if exists restaurant_sunat_settings_admin_all on public.restaurant_sunat_settings;
create policy restaurant_sunat_settings_admin_all on public.restaurant_sunat_settings
  for all to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.current_role_key()) = 'admin')
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.current_role_key()) = 'admin');

create table if not exists public.restaurant_sunat_location_settings (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  location_id uuid not null,
  establishment_code text not null check (establishment_code ~ '^[0-9]{4}$'),
  receipt_series text not null check (receipt_series ~ '^B[A-Z0-9]{3}$'),
  next_receipt_number bigint not null default 1 check (next_receipt_number > 0),
  updated_at timestamptz not null default now(),
  primary key (restaurant_id, location_id),
  unique (restaurant_id, receipt_series),
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete restrict
);
alter table public.restaurant_sunat_location_settings enable row level security;
revoke all on public.restaurant_sunat_location_settings from public, anon;
grant select, insert, update, delete on public.restaurant_sunat_location_settings to authenticated;
grant select, insert, update, delete on public.restaurant_sunat_location_settings to service_role;
drop policy if exists restaurant_sunat_location_settings_admin_all on public.restaurant_sunat_location_settings;
create policy restaurant_sunat_location_settings_admin_all on public.restaurant_sunat_location_settings
  for all to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.current_role_key()) = 'admin')
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.current_role_key()) = 'admin');

-- Provider secrets are ciphertext only and are readable by service_role only.
create table if not exists public.restaurant_sunat_provider_credentials (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  provider_key text not null check (provider_key in ('tefacturo','nubefact','efact')),
  encrypted_password text not null,
  encryption_nonce text not null,
  encryption_key_version smallint not null default 1,
  credential_owner_id uuid not null,
  environment text not null check (environment in ('test','live')),
  validated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (credential_owner_id, restaurant_id)
    references public.accounts(auth_user_id, restaurant_id) on delete cascade
);
alter table public.restaurant_sunat_provider_credentials enable row level security;
revoke all on public.restaurant_sunat_provider_credentials from public, anon, authenticated;
grant select, insert, update, delete on public.restaurant_sunat_provider_credentials to service_role;

create table if not exists public.sunat_documents (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  order_id uuid not null,
  location_id uuid not null,
  provider_key text not null check (provider_key in ('tefacturo','nubefact','efact')),
  document_type text not null default '03' check (document_type = '03'),
  status text not null default 'queued'
    check (status in ('queued','needs_data','sending','pending','rejected','confirmed')),
  series text,
  sequence_number bigint,
  provider_document_id text,
  recipient_document_type text,
  recipient_document_number text,
  recipient_name text,
  recipient_email text,
  last_error_code text,
  last_error_message text,
  provider_response jsonb not null default '{}'::jsonb check (jsonb_typeof(provider_response) = 'object'),
  attempts integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id),
  unique (restaurant_id, id),
  foreign key (order_id, restaurant_id) references public.orders(id, restaurant_id) on delete restrict,
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete restrict
);
create index if not exists sunat_documents_pending_idx
  on public.sunat_documents(status, updated_at) where status in ('queued','pending');
create index if not exists sunat_documents_restaurant_created_idx
  on public.sunat_documents(restaurant_id, created_at desc);
alter table public.sunat_documents enable row level security;
revoke all on public.sunat_documents from public, anon;
grant select on public.sunat_documents to authenticated;
grant select, insert, update, delete on public.sunat_documents to service_role;
drop policy if exists sunat_documents_restaurant_read on public.sunat_documents;
create policy sunat_documents_restaurant_read on public.sunat_documents
  for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()));

create table if not exists public.sunat_document_events (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  document_id uuid not null,
  event_key text not null check (event_key in ('queued','submitted','status_checked','rejected','confirmed','retry_requested','needs_data')),
  event_detail jsonb not null default '{}'::jsonb check (jsonb_typeof(event_detail) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (restaurant_id, document_id) references public.sunat_documents(restaurant_id, id) on delete cascade
);
create index if not exists sunat_document_events_document_idx
  on public.sunat_document_events(restaurant_id, document_id, created_at desc);
alter table public.sunat_document_events enable row level security;
revoke all on public.sunat_document_events from public, anon;
grant select on public.sunat_document_events to authenticated;
grant select, insert on public.sunat_document_events to service_role;
drop policy if exists sunat_document_events_restaurant_read on public.sunat_document_events;
create policy sunat_document_events_restaurant_read on public.sunat_document_events
  for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()));

create or replace function public.create_sunat_document_for_paid_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_provider text;
begin
  select settings.provider_key into v_provider
  from public.restaurant_sunat_settings settings
  where settings.restaurant_id = new.restaurant_id and settings.enabled;
  if v_provider is null or new.status <> 'correct' then return new; end if;
  insert into public.sunat_documents(restaurant_id, order_id, location_id, provider_key, status)
  values(new.restaurant_id, new.id, new.location_id, v_provider, 'queued')
  on conflict(order_id) do nothing;
  return new;
end;
$$;
revoke all on function public.create_sunat_document_for_paid_order() from public, anon, authenticated;
drop trigger if exists orders_create_sunat_document on public.orders;
create trigger orders_create_sunat_document after insert on public.orders
  for each row execute function public.create_sunat_document_for_paid_order();

create or replace function public.reserve_sunat_receipt_number(p_restaurant_id uuid, p_document_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_doc public.sunat_documents%rowtype; v_series text; v_number bigint;
begin
  if p_restaurant_id is null then raise exception 'sunat_restaurant_required'; end if;
  select * into v_doc from public.sunat_documents where id=p_document_id and restaurant_id=p_restaurant_id for update;
  if not found then raise exception 'sunat_document_not_found'; end if;
  if v_doc.series is not null and v_doc.sequence_number is not null then
    return jsonb_build_object('series',v_doc.series,'number',v_doc.sequence_number);
  end if;
  update public.restaurant_sunat_location_settings settings
  set next_receipt_number=settings.next_receipt_number+1, updated_at=clock_timestamp()
  where settings.restaurant_id=p_restaurant_id and settings.location_id=v_doc.location_id
  returning settings.receipt_series, settings.next_receipt_number-1 into v_series,v_number;
  if not found then raise exception 'sunat_location_series_missing'; end if;
  update public.sunat_documents set series=v_series,sequence_number=v_number,updated_at=clock_timestamp()
  where id=p_document_id and restaurant_id=p_restaurant_id;
  return jsonb_build_object('series',v_series,'number',v_number);
end;
$$;
revoke all on function public.reserve_sunat_receipt_number(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reserve_sunat_receipt_number(uuid,uuid) to service_role;

-- A confirmed CPE can enter the existing print-flow engine. No print job is
-- produced unless an active flow explicitly listens to this event.
alter table public.printing_flows drop constraint if exists printing_flows_captured_events_check;
alter table public.printing_flows add constraint printing_flows_captured_events_check check (captured_events <@ array[
  'open_order_created','open_order_updated','paid_order_created','payment_corrected',
  'kitchen_order_ready','salon_order_delivered','manual_reprint','sunat_document_accepted'
]::text[]);
alter table public.printing_flow_routes drop constraint if exists printing_flow_routes_event_keys_check;
alter table public.printing_flow_routes add constraint printing_flow_routes_event_keys_check check (event_keys <@ array[
  'open_order_created','open_order_updated','paid_order_created','payment_corrected',
  'kitchen_order_ready','salon_order_delivered','manual_reprint','sunat_document_accepted'
]::text[]);

do $$
declare v_definition text; v_signature regprocedure;
begin
  foreach v_signature in array array[
    'public.save_printing_flow(uuid,text,text[],boolean,jsonb)'::regprocedure,
    'public.enqueue_print_event(text,jsonb,uuid)'::regprocedure,
    'public.save_printing_flow_editor_graph(uuid,text,text[],boolean,jsonb,uuid[],jsonb)'::regprocedure
  ] loop
    select pg_get_functiondef(v_signature) into v_definition;
    -- Extend only the event allowlists. Avoid replacing CASE labels or payload values.
    v_definition := replace(v_definition, E'''manual_reprint''\n  ];', E'''manual_reprint'',''sunat_document_accepted''\n  ];');
    v_definition := replace(v_definition, '''manual_reprint'')', '''manual_reprint'',''sunat_document_accepted'')');
    v_definition := replace(v_definition,
      'when ''manual_reprint'' then v_object_key = ''paid_order''',
      'when ''manual_reprint'' then v_object_key = ''paid_order'' when ''sunat_document_accepted'' then v_object_key = ''event''');
    execute v_definition;
  end loop;
end;
$$;

create or replace function public.enqueue_sunat_print_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_flow record; v_plan jsonb; v_run uuid; v_payload jsonb;
begin
  if new.status <> 'confirmed' or old.status = 'confirmed' then return new; end if;
  v_payload := jsonb_build_object('schema_version',1,'event_key','sunat_document_accepted',
    'occurred_at',new.confirmed_at,'sunat_document',jsonb_build_object(
      'id',new.id,'order_id',new.order_id,'provider',new.provider_key,'document_type',new.document_type,
      'series',new.series,'number',new.sequence_number,'provider_document_id',new.provider_document_id,
      'status',new.status,'confirmed_at',new.confirmed_at));
  for v_flow in select flow.id from public.printing_flows flow
    where flow.restaurant_id=new.restaurant_id and flow.is_active
      and 'sunat_document_accepted'=any(flow.captured_events)
      and exists(select 1 from public.printing_flow_routes route where route.flow_id=flow.id
        and route.restaurant_id=flow.restaurant_id and 'sunat_document_accepted'=any(route.event_keys))
  loop
    select coalesce(jsonb_agg(jsonb_build_object(
      'route_id',route.id,'task_order',route.sort_order,'point_id',point.id,'point_name',point.name,
      'point_is_active',point.is_active,'device_id',point.device_id,'output_mode',route.output_mode,
      'transport',point.transport,'connection_type',device.connection_type,'device_model',device.model,
      'device_display_name',device.display_name,'template_id',route.template_id,'template_name',template.name,
      'template',template.format,'copies',route.copies,'cadence_ms',route.cadence_ms,
      'text_depth',route.text_depth,'data_object_key',route.data_object_key
    ) order by route.sort_order,route.id),'[]'::jsonb) into v_plan
    from public.printing_flow_routes route
    join public.printing_points point on point.id=route.point_id and point.restaurant_id=route.restaurant_id
    left join public.printing_devices device on device.id=point.device_id and device.restaurant_id=point.restaurant_id
    left join public.printing_ticket_templates template on template.id=route.template_id and template.restaurant_id=route.restaurant_id
    where route.restaurant_id=new.restaurant_id and route.flow_id=v_flow.id and 'sunat_document_accepted'=any(route.event_keys);
    insert into public.printing_flow_runs(restaurant_id,flow_id,event_id,event_key,created_by,event_payload,route_plan,state)
    values(new.restaurant_id,v_flow.id,new.id,'sunat_document_accepted',null,v_payload,v_plan,'queued')
    on conflict(flow_id,event_id) do nothing returning id into v_run;
    if v_run is not null then update public.printing_flow_runtime runtime
      set state='Running',updated_at=clock_timestamp()
      where runtime.flow_id=v_flow.id and runtime.restaurant_id=new.restaurant_id
        and runtime.motor_account_id is not null and runtime.state in ('noRunning','Running')
        and runtime.lease_until>clock_timestamp(); end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.enqueue_sunat_print_event() from public, anon, authenticated;
drop trigger if exists sunat_document_accepted_print_event on public.sunat_documents;
create trigger sunat_document_accepted_print_event after update of status on public.sunat_documents
  for each row execute function public.enqueue_sunat_print_event();

notify pgrst, 'reload schema';
