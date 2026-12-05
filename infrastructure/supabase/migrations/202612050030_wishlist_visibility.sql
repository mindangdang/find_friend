alter function public.experience_catalog_write(text,jsonb) set schema app_private;
alter function app_private.experience_catalog_write(text,jsonb) rename to experience_catalog_write_v60;
revoke all on function app_private.experience_catalog_write_v60(text,jsonb) from public,anon,authenticated,service_role;

create function public.experience_catalog_write(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if action='save' and body?'publicInterest' then
    if jsonb_typeof(body->'publicInterest') is distinct from 'boolean' then
      raise exception '위시리스트 공개 범위를 골라 주세요.';
    end if;
    perform pg_advisory_xact_lock_shared(21437,1);
    result:=app_private.experience_catalog_write_v60('save',body);
    perform app_private.experience_catalog_write_v60('interest',
      jsonb_build_object('id',body->'id','enabled',body->'publicInterest'));
    return result;
  end if;
  return app_private.experience_catalog_write_v60(action,body);
end $$;

revoke execute on function public.experience_catalog_write(text,jsonb) from public,anon;
grant execute on function public.experience_catalog_write(text,jsonb) to authenticated;

create trigger wishlist_discovery_revision after update of public_interest on app_private.activity_saves
  for each row when (old.public_interest is distinct from new.public_interest) execute function app_private.notify_intent_revision();
create trigger wishlist_delete_discovery_revision after delete on app_private.activity_saves
  for each row when (old.public_interest) execute function app_private.notify_intent_revision();
