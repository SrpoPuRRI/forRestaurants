-- Promotion codes may only be activated or paused before they expire.
-- Expired codes are removed by catalog_prune_promotion_codes.
revoke all on function public.delete_catalog_promotion_code(text) from public, anon, authenticated;
drop function if exists public.delete_catalog_promotion_code(text);
