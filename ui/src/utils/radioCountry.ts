import { i18n } from '../i18n';
import { codeNames } from './codeNames';

const names = () => codeNames[i18n.locale === 'fr' ? 'fr' : 'en'];

/** Name of a station group: a country, or "int" for the stations of no country. */
export function radioCountryName(code: string): string {
  return code === 'int' ? i18n.t('radio.international') : (names().countries[code] ?? code.toUpperCase());
}

export function languageName(code: string): string {
  return names().languages[code] ?? code;
}

const CONTINENTS = {
  europe: 'ad al at ax ba be bg by ch cy cz de dk ee es fi fo fr gb gg gi gr hr hu ie im is it je li lt lu lv mc md me mk mt nl no pl pt ro rs ru se si sj sk sm tr ua va xk',
  americas: 'ag ai ar aw bb bl bm bo bq br bs bz ca cl co cr cu cw dm do ec fk gd gf gl gp gt gy hn ht jm kn ky lc mf mq ms mx ni pa pe pm pr py sr sv sx tc tt us uy vc ve vg vi',
  africa: 'ao bf bi bj bw cd cf cg ci cm cv dj dz eg eh er et ga gh gm gn gq gw ke km lr ls ly ma mg ml mr mu mw mz na ne ng re rw sc sd sh sl sn so ss st sz td tg tn tz ug yt za zm zw',
  oceania: 'as au ck cx cc fj fm gu ki mh mp nc nf nr nu nz pf pg pn pw sb tk to tv um vu wf ws',
};

export const CONTINENT_ORDER = ['europe', 'americas', 'africa', 'asia', 'oceania'] as const;
export type Continent = (typeof CONTINENT_ORDER)[number];

const continentByCode = new Map(Object.entries(CONTINENTS).flatMap(([continent, codes]) => codes.split(' ').map((c) => [c, continent as Continent])));

/** Asia, Middle East included, is what the other lists leave. */
export const continentOf = (code: string): Continent => continentByCode.get(code) ?? 'asia';
