-- Optional DNI/RUC snapshots for POS orders and Delivery tasks.
-- Paid-order documents are kept outside public.orders so CRM order reads
-- cannot expose them as part of the existing order summary.

alter table public.open_orders
  add column customer_dni text,
  add column customer_ruc text;

alter table public.delivery_tasks
  add column customer_dni text,
  add column customer_ruc text;

create or replace function public.customer_ruc_from_dni(p_dni text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_base text;
  v_weights integer[] := array[5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  v_sum integer := 0;
  v_digit integer;
  v_index integer;
begin
  if p_dni is null or p_dni !~ '^[0-9]{8}$' then
    return null;
  end if;

  v_base := '10' || p_dni;
  for v_index in 1..10 loop
    v_sum := v_sum + pg_catalog.substr(v_base, v_index, 1)::integer * v_weights[v_index];
  end loop;

  v_digit := 11 - (v_sum % 11);
  if v_digit = 10 then
    v_digit := 0;
  elsif v_digit = 11 then
    v_digit := 1;
  end if;

  return v_base || v_digit::text;
end;
$$;

create or replace function public.customer_dni_from_order_note(p_note text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_count integer;
  v_dni text;
begin
  select count(*), min(matches.captures[1])
  into v_count, v_dni
  from pg_catalog.regexp_matches(
    coalesce(p_note, ''),
    '[.]{3}([0-9]{8})([^0-9]|$)',
    'g'
  ) as matches(captures);

  if v_count > 1 then
    raise exception using errcode = '22023', message = 'customer_document_note_ambiguous';
  end if;

  return v_dni;
end;
$$;

create or replace function public.strip_customer_dni_marker(p_note text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    pg_catalog.btrim(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          coalesce(p_note, ''),
          '[.]{3}[0-9]{8}([^0-9]|$)',
          $replace$\1$replace$,
          'g'
        ),
        '[[:blank:]]{2,}',
        ' ',
        'g'
      )
    ),
    ''
  );
$$;

create table public.order_customer_documents (
  order_id uuid primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  customer_dni text,
  customer_ruc text,
  created_at timestamptz not null default now(),
  foreign key (order_id, restaurant_id)
    references public.orders(id, restaurant_id)
    on delete cascade
    deferrable initially deferred,
  constraint order_customer_documents_pair_valid check (
    (customer_dni is null and customer_ruc is null)
    or (
      customer_dni is not null
      and customer_ruc is not null
      and customer_dni ~ '^[0-9]{8}$'
      and customer_ruc = public.customer_ruc_from_dni(customer_dni)
    )
  )
);

do $$
declare
  v_template record;
  v_format jsonb;
  v_section_order jsonb;
  v_section_index integer;
begin
  for v_template in
    select id, format
    from public.printing_ticket_templates
  loop
    v_format := coalesce(v_template.format, '{}'::jsonb);
    v_format := pg_catalog.jsonb_set(
      v_format,
      '{body}',
      coalesce(v_format->'body', '{}'::jsonb),
      true
    );
    v_format := pg_catalog.jsonb_set(
      v_format,
      '{body,show_customer_ruc}',
      coalesce(v_format #> '{body,show_customer_ruc}', 'true'::jsonb),
      true
    );
    v_format := pg_catalog.jsonb_set(
      v_format,
      '{layout}',
      coalesce(v_format->'layout', '{}'::jsonb),
      true
    );
    v_section_order := v_format #> '{layout,section_order}';
    if coalesce(pg_catalog.jsonb_typeof(v_section_order), '') <> 'array' then
      v_section_order := '["brand","header","event_title","location","order_datetime","operator","table","status","establishment_ruc","customer_ruc","note","items","payment_breakdown","total","footer"]'::jsonb;
      v_format := pg_catalog.jsonb_set(v_format, '{layout,section_order}', v_section_order, true);
    elsif not (v_section_order ? 'customer_ruc') then
      select (elements.ordinality - 1)::integer
      into v_section_index
      from pg_catalog.jsonb_array_elements_text(v_section_order)
        with ordinality as elements(value, ordinality)
      where elements.value = 'establishment_ruc'
      limit 1;

      if v_section_index is not null then
        v_section_order := pg_catalog.jsonb_insert(
          v_section_order,
          array[(v_section_index + 1)::text],
          pg_catalog.to_jsonb('customer_ruc'::text)
        );
      else
        select (elements.ordinality - 1)::integer
        into v_section_index
        from pg_catalog.jsonb_array_elements_text(v_section_order)
          with ordinality as elements(value, ordinality)
        where elements.value = 'note'
        limit 1;

        if v_section_index is null then
          v_section_order := v_section_order || '["customer_ruc"]'::jsonb;
        else
          v_section_order := pg_catalog.jsonb_insert(
            v_section_order,
            array[v_section_index::text],
            pg_catalog.to_jsonb('customer_ruc'::text)
          );
        end if;
      end if;
      v_format := pg_catalog.jsonb_set(v_format, '{layout,section_order}', v_section_order, true);
    end if;

    update public.printing_ticket_templates
    set format = v_format
    where id = v_template.id;
  end loop;
end;
$$;

alter table public.open_orders
  add constraint open_orders_customer_documents_pair_valid check (
    (customer_dni is null and customer_ruc is null)
    or (
      customer_dni is not null
      and customer_ruc is not null
      and customer_dni ~ '^[0-9]{8}$'
      and customer_ruc = public.customer_ruc_from_dni(customer_dni)
    )
  );

alter table public.delivery_tasks
  add constraint delivery_tasks_customer_documents_pair_valid check (
    (customer_dni is null and customer_ruc is null)
    or (
      customer_dni is not null
      and customer_ruc is not null
      and customer_dni ~ '^[0-9]{8}$'
      and customer_ruc = public.customer_ruc_from_dni(customer_dni)
    )
  );

comment on column public.open_orders.customer_dni is
  'Optional DNI snapshot extracted only from this order note.';
comment on column public.open_orders.customer_ruc is
  'Optional RUC calculated from the DNI in this order note; not confirmed with SUNAT.';
comment on column public.delivery_tasks.customer_dni is
  'Optional DNI snapshot extracted only from delivery_tasks.order_note.';
comment on column public.delivery_tasks.customer_ruc is
  'Optional RUC calculated from the DNI in this task note; not confirmed with SUNAT.';
comment on table public.order_customer_documents is
  'Optional paid-order DNI/RUC snapshots, separate from CRM order summaries.';

create or replace function public.capture_open_order_customer_document()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_dni text;
begin
  v_dni := public.customer_dni_from_order_note(new.note);
  new.customer_dni := v_dni;
  new.customer_ruc := public.customer_ruc_from_dni(v_dni);
  return new;
end;
$$;

revoke all on function public.capture_open_order_customer_document() from public, anon, authenticated;
drop trigger if exists open_orders_capture_customer_document on public.open_orders;
create trigger open_orders_capture_customer_document
  before insert or update of note on public.open_orders
  for each row execute function public.capture_open_order_customer_document();

create or replace function public.capture_delivery_task_customer_document()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_dni text;
begin
  v_dni := public.customer_dni_from_order_note(new.order_note);
  new.customer_dni := v_dni;
  new.customer_ruc := public.customer_ruc_from_dni(v_dni);
  new.order_note := coalesce(public.strip_customer_dni_marker(new.order_note), '');
  return new;
end;
$$;

revoke all on function public.capture_delivery_task_customer_document() from public, anon, authenticated;
drop trigger if exists delivery_tasks_capture_customer_document on public.delivery_tasks;
create trigger delivery_tasks_capture_customer_document
  before insert or update of order_note on public.delivery_tasks
  for each row execute function public.capture_delivery_task_customer_document();

create or replace function public.capture_paid_order_customer_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dni text;
  v_ruc text;
begin
  v_dni := public.customer_dni_from_order_note(new.note);
  v_ruc := public.customer_ruc_from_dni(v_dni);

  insert into public.order_customer_documents (
    order_id, restaurant_id, customer_dni, customer_ruc
  )
  values (new.id, new.restaurant_id, v_dni, v_ruc);

  new.note := public.strip_customer_dni_marker(new.note);
  return new;
end;
$$;

revoke all on function public.capture_paid_order_customer_document() from public, anon, authenticated;
drop trigger if exists orders_capture_customer_document on public.orders;
create trigger orders_capture_customer_document
  before insert on public.orders
  for each row execute function public.capture_paid_order_customer_document();

alter table public.order_customer_documents enable row level security;
revoke all on public.order_customer_documents from public, anon, authenticated;
grant select on public.order_customer_documents to authenticated;
drop policy if exists order_customer_documents_read on public.order_customer_documents;
create policy order_customer_documents_read on public.order_customer_documents
  for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.current_has_permission('orders'))
      or (select public.current_has_permission('payments'))
    )
  );

create or replace function public.pay_open_order_manual(
  p_order_id uuid,
  p_expected_revision integer,
  p_existing_transaction_ids uuid[],
  p_manual_allocations jsonb,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_location uuid;
  v_open public.open_orders%rowtype;
  v_result jsonb;
  v_paid public.orders%rowtype;
  v_request_order_id uuid;
  v_fingerprint text;
  v_delivery_dni text;
  v_order_dni text;
  v_effective_note text;
begin
  if v_restaurant_id is null or auth.uid() is null or not public.current_has_permission('payments') then
    raise exception 'payment_permission_denied';
  end if;

  select a.location_id into v_location
  from public.accounts a
  where a.auth_user_id = auth.uid()
    and a.restaurant_id = v_restaurant_id
    and a.is_active;

  select o.* into v_open
  from public.open_orders o
  where o.id = p_order_id
    and o.restaurant_id = v_restaurant_id
  for update;

  if v_open.id is null then
    raise exception using errcode = 'P0002', message = 'Open order is no longer available';
  end if;
  if public.current_role_key() <> 'admin' and v_open.location_id is distinct from v_location then
    raise exception 'Location forbidden';
  end if;

  v_effective_note := v_open.note;
  select task.customer_dni into v_delivery_dni
  from public.delivery_tasks task
  where task.restaurant_id = v_restaurant_id
    and task.linked_open_order_id = p_order_id
  for share;

  if v_delivery_dni is not null then
    v_order_dni := public.customer_dni_from_order_note(v_open.note);
    if v_order_dni is null and pg_catalog.strpos(coalesce(v_open.note, ''), '...') = 0 then
      v_effective_note := pg_catalog.concat_ws(
        ' ',
        nullif(pg_catalog.btrim(v_open.note), ''),
        '...' || v_delivery_dni
      );
    elsif v_order_dni is null then
      raise exception using errcode = '22023', message = 'delivery_customer_document_note_invalid';
    elsif v_order_dni <> v_delivery_dni then
      raise exception using errcode = '22023', message = 'delivery_customer_document_conflict';
    end if;
  end if;

  if v_open.status = 'paid' then
    select o.* into v_paid
    from public.orders o
    where o.restaurant_id = v_restaurant_id
      and o.payment_request_id = p_request_id
      and o.id = v_open.paid_order_id;
    if found then
      v_fingerprint := md5(pg_catalog.jsonb_build_array(
        v_open.location_id,
        v_effective_note,
        v_open.items,
        coalesce(p_existing_transaction_ids, '{}'::uuid[]),
        p_manual_allocations
      )::text);
      if v_paid.payment_request_fingerprint is distinct from v_fingerprint then
        raise exception 'payment_request_conflict';
      end if;
      return pg_catalog.jsonb_build_object(
        'order_id', v_paid.id,
        'total', v_paid.total,
        'status', 'paid',
        'open_order_id', p_order_id,
        'replayed', true
      );
    end if;
  end if;

  if v_open.status <> 'open' then
    raise exception using errcode = 'P0002', message = 'Open order is no longer available';
  end if;
  if public.current_role_key() <> 'admin' and v_open.location_id is distinct from v_location then
    raise exception 'Location forbidden';
  end if;
  if v_open.revision <> p_expected_revision then
    raise exception using errcode = '40001', message = 'Open order changed; reload the latest version';
  end if;

  select o.id into v_request_order_id
  from public.orders o
  where o.restaurant_id = v_restaurant_id
    and o.payment_request_id = p_request_id;
  if v_request_order_id is not null then
    raise exception 'payment_request_conflict';
  end if;

  v_result := public.record_paid_order_manual(
    v_open.location_id,
    v_effective_note,
    v_open.items,
    p_existing_transaction_ids,
    p_manual_allocations,
    p_request_id
  );

  update public.open_orders
  set status = 'paid',
      paid_order_id = (v_result->>'order_id')::uuid,
      revision = revision + 1,
      updated_at = now(),
      closed_at = now()
  where id = p_order_id
    and restaurant_id = v_restaurant_id;

  return v_result || pg_catalog.jsonb_build_object('open_order_id', p_order_id, 'status', 'paid');
end;
$$;

revoke all on function public.pay_open_order_manual(uuid, integer, uuid[], jsonb, uuid) from public, anon;
grant execute on function public.pay_open_order_manual(uuid, integer, uuid[], jsonb, uuid) to authenticated;

do $$
begin
  if public.customer_ruc_from_dni('19162624') is distinct from '10191626244'
     or public.customer_ruc_from_dni('12345678') is distinct from '10123456781'
     or public.customer_ruc_from_dni(null) is not null then
    raise exception 'customer_ruc_from_dni_validation_failed';
  end if;
  if public.customer_dni_from_order_note('Factura ...12345678')
       is distinct from '12345678'
     or public.strip_customer_dni_marker('Factura ...12345678')
       is distinct from 'Factura' then
    raise exception 'customer_document_note_validation_failed';
  end if;

  begin
    perform public.customer_dni_from_order_note('...12345678 ...87654321');
    raise exception 'customer_document_note_ambiguity_not_rejected';
  exception
    when sqlstate '22023' then
      if sqlerrm <> 'customer_document_note_ambiguous' then
        raise;
      end if;
  end;
end;
$$;

notify pgrst, 'reload schema';
