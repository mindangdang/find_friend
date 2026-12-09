create function public.can_draft_experience() returns boolean
language sql stable security definer set search_path='' as $$
  select app_private.v82_partner_role(auth.uid(),null) is not distinct from 'PLATFORM'
    or exists (
      select 1 from app_private.v82_partner_members m
      where m.uid=auth.uid()
        and app_private.v82_partner_role(m.uid,m.partner) in ('ADMIN','OPERATOR'))
$$;

revoke all on function public.can_draft_experience() from public,anon,authenticated;
grant execute on function public.can_draft_experience() to authenticated;
