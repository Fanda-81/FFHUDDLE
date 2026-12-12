import type { StadiumId, UiLang } from '../ui/stadiums';

export const CITY_ZONES: Record<StadiumId, string> = {
  xmas: 'Asia/Shanghai', shenzhen: 'Asia/Shanghai', shanghai: 'Asia/Shanghai',
  beijing: 'Asia/Shanghai', hangzhou: 'Asia/Shanghai',
  montreal: 'America/Toronto',
  sydney: 'Australia/Sydney', melbourne: 'Australia/Melbourne',
};

export function cityClock(id: StadiumId, lang: UiLang) {
  const timeZone = CITY_ZONES[id];
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
    timeZoneName: 'shortOffset',
  });
  const date = new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-AU', {
    timeZone, weekday: 'short', month: 'short', day: 'numeric',
  });
  return (now: Date) => {
    const values = Object.fromEntries(formatter.formatToParts(now).map(({type,value}) => [type,value]));
    const localHour = Number(values.hour);
    const offset = values.timeZoneName.replace('GMT','UTC');
    const zone = timeZone === 'Asia/Shanghai'
      ? offset
      : timeZone === 'America/Toronto'
        ? (offset === 'UTC-4' ? 'EDT' : 'EST') + ' · ' + offset
        : (offset === 'UTC+11' ? 'AEDT' : 'AEST') + ' · ' + offset;
    return { time: [values.hour, values.minute, values.second].join(':'), zone,
      day: localHour >= 6 && localHour < 18, date: date.format(now) };
  };
}
