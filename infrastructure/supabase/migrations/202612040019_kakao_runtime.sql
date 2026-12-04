create function public.kakao_route_current(a uuid,b uuid,ar uuid,br uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select not app_private.mock() and app_private.active(a) and app_private.active(b)
    and app_private.transit_consented(a) and app_private.transit_consented(b) and not app_private.pair_blocked(a,b)
    and exists(select 1 from public.user_locations x where (x.user_id,x.revision)=(a,ar))
    and exists(select 1 from public.user_locations y where (y.user_id,y.revision)=(b,br))
    and exists(select 1 from app_private.route_leases l where (l.from_id,l.to_id)=(a,b) and l.expires_at>now())
$$;

create function app_private.enqueue_kakao_refresh() returns void
language plpgsql security definer set search_path='' as $$
declare endpoint text; worker_secret text; auth_key text;
begin
  if app_private.mock() or to_regclass('vault.decrypted_secrets') is null
    or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then return; end if;
  execute $vault$
    select max(decrypted_secret) filter(where name='dongne_transit_endpoint'),
      max(decrypted_secret) filter(where name='dongne_transit_worker'),
      max(decrypted_secret) filter(where name='dongne_transit_gateway_key')
    from vault.decrypted_secrets where name in ('dongne_transit_endpoint','dongne_transit_worker','dongne_transit_gateway_key')
  $vault$ into endpoint,worker_secret,auth_key;
  if endpoint is null or worker_secret is null or auth_key is null
    or endpoint !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/transit-refresh$' then return; end if;
  execute 'select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=15000)'
    using endpoint,jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||worker_secret,'apikey',auth_key),'{}'::jsonb;
end $$;

select cron.schedule('dongne-kakao-transit','*/10 * * * *','select app_private.enqueue_kakao_refresh()');

revoke execute on function app_private.enqueue_kakao_refresh() from public,anon,authenticated;
revoke execute on function public.kakao_route_current(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.kakao_route_current(uuid,uuid,uuid,uuid) to service_role;
