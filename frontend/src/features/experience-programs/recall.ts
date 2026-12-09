import { interpretedIntent } from '@/features/meeting-intents/contract';
import { getLocalAiOrigin } from '@/features/ai/config';
import { supabase } from '@/lib/api';
import { recallFilters, type RecallFilters } from './connections-api';

const prohibited = /얼굴|생김새|외모|키가|몸무게|체중|전화번호|연락처|카톡|주소|실시간\s*위치|주민등록|비공개|채팅\s*(내용|기록)|메시지\s*(내용|기록)|직장|학교|집이|\d{3}[- ]?\d{4}[- ]?\d{4}|@/u;
const ageBand = /(20|30|40|50|60|70|80|90|100|110)\s*대(?:\s*(초반|중반|후반))?/u;
const exactAge = /\b(1[89]|[2-9]\d|1[01]\d|120)\s*(?:살|세)/u;
const podWords = /같은\s*(?:소그룹|조)|우리\s*(?:소그룹|조)|같은\s*팀/u;
const nicknameWords = /(?:닉네임|이름)(?:이|은|는)?\s*[:：]?\s*["“]?([\p{L}\p{N}_]{1,24})/u;
const simpleText = /^[\p{L}\p{N}_]{1,24}$/u;
const plainTerms = /^[\p{L}\p{N}_]+(?:\s+[\p{L}\p{N}_]+){0,2}$/u;

export function recallFromText(raw: string): RecallFilters {
  const text = raw.trim().normalize('NFKC');
  if (prohibited.test(text)) throw new Error('공개 닉네임, 공개 나이, 관심사와 같은 소그룹 여부로 찾아 주세요.');
  const band = ageBand.exec(text);
  const age = exactAge.exec(text);
  const nickname = nicknameWords.exec(text)?.[1];
  const bandOffset = band?.[2] === '중반' ? 3 : band?.[2] === '후반' ? 7 : 0;
  const minimum = band ? Number(band[1]) + bandOffset : age ? Number(age[1]) : undefined;
  const maximum = band && minimum !== undefined ? Number(band[1]) + (band[2] === '초반' ? 2 : band[2] === '중반' ? 6 : 9) : minimum;
  const cleaned = text.replace(ageBand, '').replace(exactAge, '').replace(podWords, '').replace(nicknameWords, '')
    .replace(/같이\s*참석|함께\s*참석|좋아하[는던]|관심\s*있[는던]|즐기[는던]|같이\s*있[었던는]+|소개에|참가자|사람|찾아\s*줘|찾기|누구|했던/gu, ' ');
  const terms = simpleText.test(cleaned) ? [cleaned] : (cleaned.match(/[\p{L}\p{N}_]{2,24}/gu) ?? [])
    .map((term) => term.replace(/(?:에서|처럼|하고|이라|이랑|에게|[을를은는이가도])$/u, '')).filter((term) => term.length >= 2);
  return recallFilters.parse({ terms: [...new Set(terms)].slice(0, 6), nickname, minAge: minimum, maxAge: maximum,
    samePod: podWords.test(text) });
}

export async function prepareRecall(raw: string) {
  const manual = recallFromText(raw);
  const origin = getLocalAiOrigin();
  const text = raw.trim().normalize('NFKC');
  const explicit = text.replace(ageBand, '').replace(exactAge, '').replace(podWords, '').replace(nicknameWords, '').replace(/[\s"”]/gu, '');
  if (!origin || !explicit || plainTerms.test(text) && !/(?:찾아|사람|기억|누구)/u.test(text)) return { filters: manual, model: false };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return { filters: manual, model: false };
    const response = await fetch(origin + '/api/v1/ai/participants/interpret', {
      method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: raw.trim() }),
    });
    if (!response.ok) return { filters: manual, model: false };
    const result = recallFilters.parse(await response.json());
    if (!(result.terms?.length || result.nickname || result.samePod)) return { filters: manual, model: false };
    return { filters: { ...manual, terms: result.terms?.length ? result.terms : manual.terms,
      nickname: manual.nickname ?? result.nickname }, model: true };
  } catch {
    return { filters: manual, model: false };
  } finally {
    clearTimeout(timeout);
  }
}

export async function interpretLocalDraft(text: string) {
  const origin = getLocalAiOrigin();
  if (!origin || prohibited.test(text)) return undefined;
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return undefined;
    const response = await fetch(origin + '/api/v1/ai/intents/interpret', {
      method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, timezone: 'Asia/Seoul' }),
    });
    return response.ok ? interpretedIntent.parse(await response.json()).draft : undefined;
  } catch {
    return undefined;
  }
}
