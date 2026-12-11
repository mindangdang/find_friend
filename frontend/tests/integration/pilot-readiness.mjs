import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { projectRoot } from '../../../scripts/local-db.mjs';
import { stackEnvironment } from '../../../scripts/local-env.mjs';

const workdir = realpathSync(process.env.DONGNE_TEST_STACK_DIR);
const apiPort = process.env.DONGNE_TEST_API_PORT;
const dbPort = process.env.DONGNE_TEST_DB_PORT;
assert.ok(relative(projectRoot, workdir).startsWith('..'));
assert.deepEqual([apiPort, dbPort], ['61631', '61632']);
const url = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const uid = ['60000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000002'];
const sql = `
begin;
do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization); end$$;
update app_private.runtime set mock=false,test_now=null,environment='staging';
insert into auth.users(id,aud,role) values ('${uid[0]}','authenticated','authenticated'),('${uid[1]}','authenticated','authenticated');
insert into public.private_user_data(user_id) values ('${uid[1]}');
insert into app_private.admins(user_id) values ('${uid[0]}');
update app_private.v12_settings set policy_version='fixture-1',terms_url='https://terms.example.test',
  privacy_url='https://privacy.example.test',identity_verification=true,face_review=true;
set local role authenticated;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal1"}';
do $$begin
  assert not (public.pilot_access('status')->>'matching')::boolean;
  assert not (public.pilot_access('status')->>'payment')::boolean;
  assert not has_function_privilege(current_user,'public.pilot_identity(uuid,text,uuid,jsonb)','EXECUTE');
  begin perform public.pilot_health('status');
    raise exception 'AAL1 saw operations health' using errcode='ZX000'; exception when insufficient_privilege then null; end;
  assert not has_function_privilege(current_user,'public.pilot_apple_event(text,text,text,timestamp with time zone)','EXECUTE');
  begin perform public.pilot_access('switch','{"capability":"matching","enabled":true}');
    raise exception 'AAL1 was allowed' using errcode='ZX000'; exception when raise_exception then null; end;
  begin perform public.pilot_access('consent','{"version":"wrong","agreed":true}');
    raise exception 'Outdated consent was allowed' using errcode='ZX000'; exception when raise_exception then null; end;
end$$;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal2"}';
select public.pilot_access('switch','{"capability":"matching","enabled":true}');
select public.pilot_access('consent','{"version":"fixture-1","agreed":true}');
set local request.jwt.claims='{"sub":"${uid[1]}","aal":"aal1"}';
select public.pilot_access('consent','{"version":"fixture-1","agreed":true}');
do $$begin
  assert (public.pilot_access('status')->>'consented')::boolean;
  assert not (public.pilot_access('status')->>'matching')::boolean;
  begin perform public.pilot_face_review('list');
    raise exception 'Non-operator accessed facial review' using errcode='ZX000'; exception when raise_exception then null; end;
end$$;
reset role;
do $$
declare one uuid; second uuid; proof jsonb; path text;
begin
  one:=(public.pilot_identity('${uid[0]}','start')->>'attempt')::uuid;
  second:=(public.pilot_identity('${uid[1]}','start')->>'attempt')::uuid;
  assert one<>second;
  proof:=jsonb_build_object('phone','01000001234','birthday',(current_date-interval '25 years')::date,'confirmedAt',statement_timestamp());
  begin perform public.pilot_identity('${uid[1]}','finish',one,proof);
    raise exception 'Other account attempt was accepted' using errcode='ZX000'; exception when raise_exception then null; end;
  begin perform public.pilot_identity('${uid[0]}','finish',one,proof||jsonb_build_object('birthday',current_date));
    raise exception 'Underage proof was accepted' using errcode='ZX000'; exception when raise_exception then null; end;
  assert (public.pilot_identity('${uid[0]}','finish',one,proof)->>'verified')::boolean;
  assert (public.pilot_identity('${uid[0]}','finish',one,proof)->>'verified')::boolean;
  begin perform public.pilot_identity('${uid[1]}','finish',second,proof);
    raise exception 'Duplicate identity was accepted' using errcode='ZX000'; exception when raise_exception then null; end;
  assert (select identity_at is null from public.private_user_data where user_id='${uid[1]}');
  assert (select terms_at is not null from public.private_user_data where user_id='${uid[1]}');
  assert (select count(*)=1 from app_private.verified_contact_phones where user_id in ('${uid[0]}','${uid[1]}'));
  assert public.pilot_profile_photo('${uid[0]}','reserve')->>'photo' like '${uid[0]}/%';
  begin perform public.pilot_profile_photo('${uid[1]}','reserve');
    raise exception 'Unverified account reserved a photo' using errcode='ZX000'; exception when raise_exception then null; end;
  assert (public.pilot_identity('${uid[1]}','finish',second,proof||'{"phone":"01000001235"}'::jsonb)->>'verified')::boolean;
  path:=public.pilot_profile_photo('${uid[1]}','reserve')->>'photo';
  insert into storage.objects(bucket_id,name) values('profile-photos',path);
  perform public.pilot_profile_photo('${uid[1]}','publish',path);
  assert public.pilot_face_preview_for('${uid[0]}','${uid[1]}')->>'photo'=path;
  perform set_config('test.photo_path',path,true);
  assert app_private.v12_enabled('matching') and not app_private.v12_allowed('${uid[0]}','matching');
end$$;
set local role authenticated;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal1"}';
do $$begin
  assert not exists(select 1 from storage.objects where name=current_setting('test.photo_path'));
  begin perform public.pilot_face_review('approve_in_person','${uid[1]}',current_setting('test.photo_path'));
    raise exception 'AAL1 approved a face photo' using errcode='ZX000'; exception when raise_exception then null; end;
end$$;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal2"}';
select public.pilot_face_review('approve_in_person','${uid[1]}',current_setting('test.photo_path'));
do $$begin
  assert not exists(select 1 from storage.objects where name=current_setting('test.photo_path'));
end$$;
set local request.jwt.claims='{"sub":"${uid[1]}","aal":"aal1"}';
do $$begin
  assert exists(select 1 from storage.objects where name=current_setting('test.photo_path'));
end$$;
reset role;
do $$begin
  assert (select state='VERIFIED' from app_private.v12_face_submissions where uid='${uid[1]}');
  assert (select face_at is not null from public.private_user_data where user_id='${uid[1]}');
end$$;
insert into public.profiles(user_id,nickname,gender,photo_path,bio,region)
  values('${uid[1]}','파일럿 검증','미공개',current_setting('test.photo_path'),'','대전 유성구'),
    ('${uid[0]}','검토 운영자','미공개','${uid[0]}/fixture.jpg','','대전 유성구');
insert into app_private.friend_group_queue(uid,state,min_age,max_age,km,schedule,occupation,purpose,budget)
  values('${uid[1]}','WAITING',19,29,5,array['WEEKEND'],'student','friend',0);
select app_private.event('${uid[1]}','friend_group_offer_expired');
update public.private_user_data set status='ACTIVE' where user_id='${uid[1]}';
update auth.users set email='pilot-test@privaterelay.appleid.com',email_confirmed_at=statement_timestamp() where id='${uid[1]}';
update app_private.runtime set environment='production';
set local role authenticated;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal2"}';
select public.pilot_access('approve','{"uid":"${uid[1]}","enabled":true}');
set local request.jwt.claims='{"sub":"${uid[1]}","aal":"aal1"}';
select public.pilot_access('visit');
select public.pilot_access('visit');
select public.pilot_operations('email_consent','{"enabled":true}');
do $$begin
  assert (public.pilot_operations('email_preference')->>'enabled')::boolean;
  begin perform public.pilot_operations('phone_change','{"uid":"${uid[1]}","enabled":true}');
    raise exception 'Participant authorized a phone change' using errcode='ZX000'; exception when raise_exception then null; end;
end$$;
reset role;
insert into public.notifications(id,user_id,title,body,path,created_at)
  values('60000000-0000-4000-8000-000000000040','${uid[1]}','새 친구 그룹 제안','정해진 시간 안에 응답해 주세요.','/',statement_timestamp());
set local role authenticated;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal2"}';
select public.pilot_operations('phone_change','{"uid":"${uid[1]}","enabled":true}');
do $$begin
  assert public.pilot_health('status') @> '{"database":true,"policyConfigured":true,"environment":"production"}';
  begin perform public.pilot_health('heartbeat','payments');
    raise exception 'Interactive operator recorded a worker heartbeat' using errcode='ZX000'; exception when insufficient_privilege then null; end;
  assert public.pilot_operations('status') @> '{"waiting":1,"groups":0,"scheduled":0}';
  assert public.pilot_operations('participant','{"uid":"${uid[1]}"}')
    @> '{"matchState":"WAITING","lastMatchFailure":"응답 기한 만료"}';
  assert (public.pilot_operations('email_queue')->0->>'id')='60000000-0000-4000-8000-000000000040';
  assert public.pilot_operations('email_reserve','{"id":"60000000-0000-4000-8000-000000000040"}')->>'email'
    ='pilot-test@privaterelay.appleid.com';
end$$;
reset role;
do $$
declare metrics jsonb; attempt uuid; proof jsonb; original_digest bytea;
begin
  insert into auth.identities(user_id,provider,provider_id,identity_data,created_at) values
    ('${uid[0]}','google','synthetic-dropout','{"sub":"synthetic-dropout"}',statement_timestamp()-interval '40 minutes'),
    ('${uid[1]}','apple','synthetic-apple-subject','{"sub":"synthetic-apple-subject"}',statement_timestamp()-interval '25 minutes');
  perform app_private.event('${uid[1]}','signup_completed');
  perform app_private.event('${uid[1]}','friend_group_queued');
  perform public.pilot_apple_event('synthetic-relay-off','synthetic-apple-subject','email-disabled',statement_timestamp());
  assert not exists(select 1 from app_private.v12_email_preferences where uid='${uid[1]}');
  assert (public.pilot_identity('${uid[1]}','change_status')->>'available')::boolean;
  attempt:=(public.pilot_identity('${uid[1]}','change_start')->>'attempt')::uuid;
  proof:=jsonb_build_object('phone','01000001234','birthday',(current_date-interval '25 years')::date,'confirmedAt',statement_timestamp());
  original_digest:=app_private.verified_contact_digest('${uid[1]}');
  begin perform public.pilot_identity('${uid[1]}','finish',attempt,proof);
    raise exception 'Phone change accepted a number linked to another account' using errcode='ZX000'; exception when raise_exception then null; end;
  proof:=proof||'{"phone":"01000001236"}'::jsonb;
  begin perform public.pilot_identity('${uid[1]}','finish',attempt,proof||jsonb_build_object('birthday',current_date-interval '24 years'));
    raise exception 'Phone change accepted a different date of birth' using errcode='ZX000'; exception when raise_exception then null; end;
  assert app_private.verified_contact_digest('${uid[1]}')=original_digest;
  insert into app_private.contact_blocks(owner_id,digest,suffix)
    values('${uid[0]}',app_private.contact_digest('+821000001236'),'36');
  assert not app_private.discovery_blocked('${uid[0]}','${uid[1]}');
  assert (public.pilot_identity('${uid[1]}','finish',attempt,proof)->>'verified')::boolean;
  assert (public.pilot_identity('${uid[1]}','finish',attempt,proof)->>'verified')::boolean;
  assert not (public.pilot_identity('${uid[1]}','change_status')->>'available')::boolean;
  assert app_private.v12_member('${uid[1]}');
  assert app_private.discovery_blocked('${uid[0]}','${uid[1]}');
  assert exists(select 1 from public.discovery_revisions where viewer='${uid[0]}');
  metrics:=app_private.v12_friend_group_pilot(array['${uid[0]}'::uuid,'${uid[1]}'::uuid],
    statement_timestamp()-interval '1 hour',statement_timestamp());
  assert (metrics#>>'{signup,signedInVisitUsers}')::int=1;
  assert (metrics#>>'{matching,participants}')::int=1;
  assert (metrics#>>'{activation,livePayments}')::int=0;
  assert metrics->'kpi' @> '{"signup":{"numerator":1,"denominator":2},"offer":{"numerator":0,"denominator":1},"meeting14":{"numerator":0,"denominator":0}}';
  metrics:=app_private.v123_engagement_pilot(array['${uid[0]}'::uuid,'${uid[1]}'::uuid],
    statement_timestamp()-interval '1 hour',statement_timestamp());
  assert metrics->'timeline' @> '{"activated":0,"observed6h":0,"observed24h":0,"observedOriginalWindow":0}';
  assert metrics->'interest'='[]'::jsonb and metrics->'joint'='[]'::jsonb and metrics->'observations'='[]'::jsonb;
  assert metrics#>'{pilot,kpi,offer}' @> '{"numerator":0,"denominator":1}';
  assert (select count(*)=1 from public.audit_logs where actor='${uid[1]}' and event='pilot_member_visited');
end$$;
set local role authenticated;
set local request.jwt.claims='{"sub":"${uid[0]}","aal":"aal2"}';
do $$begin
  assert public.pilot_operations('email_queue')='[]'::jsonb;
  begin perform public.pilot_operations('email_sent','{"id":"60000000-0000-4000-8000-000000000040"}');
    raise exception 'Email marked as sent after withdrawal' using errcode='ZX000'; exception when raise_exception then null; end;
end$$;
set local request.jwt.claims='{"sub":"${uid[1]}","aal":"aal1"}';
do $$begin
  begin perform public.pilot_ai_reserve(2,2,3,3);
    raise exception 'Production reserved AI budget' using errcode='ZX000'; exception when insufficient_privilege then null; end;
  begin perform public.pilot_operations('email_consent','{"enabled":true}');
    raise exception 'Disabled Apple relay enabled email consent' using errcode='ZX000'; exception when raise_exception then null; end;
end$$;
reset role;
set local role service_role;
set local request.jwt.claims='{"role":"service_role"}';
do $$begin
  assert public.pilot_health('heartbeat','photos') @> '{"workers":{"photos":{"healthy":true}}}';
  assert public.pilot_health('status') @> '{"workers":{"photos":{"healthy":true}}}';
end$$;
rollback;`;
execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], { input: sql, env, stdio: ['pipe', 'ignore', 'inherit'] });
console.log('PASS pilot defaults, consent, PASS and phone change, photo and storage isolation, Apple relay and metrics');

// Exercise committed reservations over independent sessions on the disposable staging stack.
const fixtureKey = 'synthetic-ai-budget-key'.padEnd(40, '_');
const psqlArgs = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
execFileSync('psql', psqlArgs, { env, stdio: ['pipe', 'ignore', 'inherit'], input: `
  update app_private.runtime set mock=false,test_now=null,environment='staging';
  insert into auth.users(id,aud,role) values ('${uid[0]}','authenticated','authenticated'),('${uid[1]}','authenticated','authenticated');
  select vault.create_secret('${fixtureKey}','dongne_ai_budget_secret');
` });
async function reserve(actor) {
  const db = spawn('psql', psqlArgs, { env, stdio: ['pipe', 'pipe', 'inherit'] });
  let output = '';
  db.stdout.setEncoding('utf8').on('data', (part) => { output += part; });
  db.stdin.end(`
    begin;
    set local role authenticated;
    set local request.jwt.claims='{"role":"authenticated","sub":"${actor}"}';
    set local request.headers='{"x-dongne-ai-budget":"${fixtureKey}"}';
    select public.pilot_ai_reserve(120,2,1200,3);
    commit;
  `);
  const [status] = await once(db, 'close');
  assert.equal(status, 0);
  assert.match(output.trim(), /^\d+$/);
  return Number(output.trim());
}
const firstAccount = await Promise.all(Array.from({ length: 5 }, () => reserve(uid[0])));
assert.equal(firstAccount.filter((wait) => wait === 0).length, 2);
const secondAccount = await Promise.all(Array.from({ length: 5 }, () => reserve(uid[1])));
assert.equal(secondAccount.filter((wait) => wait === 0).length, 1);
assert.ok(await reserve(uid[1]) > 0, 'new DB sessions preserve the shared limit');
console.log('PASS concurrent shared staging AI budget, user and overall limits, production denied');
