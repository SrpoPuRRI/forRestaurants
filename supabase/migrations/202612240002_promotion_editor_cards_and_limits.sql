-- Enforce the individual per-promotion claim cap at the editor's supported limit.
update public.catalog_promotion_definitions set max_claims_per_order=5 where max_claims_per_order>5;
alter table public.catalog_promotion_definitions drop constraint if exists catalog_promotion_definitions_max_claims_per_order_check;
alter table public.catalog_promotion_definitions add constraint catalog_promotion_definitions_max_claims_per_order_check check(max_claims_per_order between 1 and 5);
