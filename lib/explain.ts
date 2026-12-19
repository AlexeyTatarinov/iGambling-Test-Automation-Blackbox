/**
 * Turns a raw test failure into something a person can act on: what is wrong,
 * where, how to check it by hand, and whether the site is to blame at all.
 *
 * Pure text in, text out (no Node imports): the server uses it for the API,
 * reports and alerts, the web app uses the types, grouping and vendorReport().
 *
 * `cause` is the same for every check that hit the same problem, so nine pages
 * that miss one font become one card instead of nine.
 */

export type ULang = 'ru' | 'uk' | 'en';
export type L = Record<ULang, string>;

export interface Explanation {
  cause: string;
  /** site = looks like a real bug; check = look at it by hand first; env = proxy, network or the bot itself. */
  likely: 'site' | 'check' | 'env';
  title: L;
  what: L;
  expected: L;
  actual: L;
  steps: L[];
  /** Pages where it was seen. */
  where: string[];
  /** The exact things found: file addresses, phrases, offers. */
  found: string[];
  /** What to look for on the screenshot, or why it shows nothing wrong. */
  screenshot?: L;
}

export interface ExplainInput {
  title: string;
  error?: string;
  project: string;
}
export interface ExplainSite {
  id: string;
  baseUrl: string;
  geo?: string;
  currency?: string;
  defaultLanguage?: string;
}

const l = (ru: string, uk: string, en: string): L => ({ ru, uk, en });
const LANG_NAME: Record<string, L> = {
  es: l('испанский', 'іспанська', 'Spanish'),
  pt: l('португальский', 'португальська', 'Portuguese'),
  en: l('английский', 'англійська', 'English'),
};
const langName = (x: string) => LANG_NAME[x] ?? l(x, x, x);

/** Objects of a Playwright "expected [] received [...]" diff. */
function diffObjects(error: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const raw of error.split('\n')) {
    const line = raw.replace(/^\s*[+-]?\s*/, '');
    if (/^Object \{/.test(line)) out.push({});
    const m = /^"(\w+)": (.*?),?$/.exec(line);
    if (m && out.length) out.at(-1)![m[1]] = unquote(m[2]);
  }
  return out;
}

/** Plain strings of such a diff. */
const diffStrings = (error: string) =>
  error
    .split('\n')
    .map((x) => /^\s*\+\s+"((?:[^"\\]|\\.)*)",?$/.exec(x)?.[1])
    .filter((x): x is string => x !== undefined)
    .map((x) => unquote(`"${x}"`));

function unquote(s: string): string {
  try {
    return String(JSON.parse(s));
  } catch {
    return s.replace(/^"|"$/g, '');
  }
}

const uniq = <T,>(a: T[]) => [...new Set(a)];
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
};
const fileOf = (u: string) => pathOf(u).split('/').pop() || u;

const open = (url: string, geo?: string): L =>
  geo
    ? l(`Откройте ${url} (с IP страны ${geo})`, `Відкрийте ${url} (з IP країни ${geo})`, `Open ${url} (from an IP address in ${geo})`)
    : l(`Откройте ${url}`, `Відкрийте ${url}`, `Open ${url}`);
const LOGIN = l('Войдите в тестовый аккаунт', 'Увійдіть у тестовий акаунт', 'Log in to a player account');
const DEVTOOLS = l(
  'Нажмите F12, откройте вкладку «Network» (Сеть) и обновите страницу',
  'Натисніть F12, відкрийте вкладку «Network» (Мережа) та оновіть сторінку',
  'Press F12, open the "Network" tab and reload the page',
);
const NOT_VISIBLE = l(
  'На скриншоте страница выглядит нормально: эту проблему глазами не видно, её можно увидеть только шагами ниже.',
  'На скриншоті сторінка виглядає нормально: цю проблему не видно оком, її можна побачити лише кроками нижче.',
  'The page looks fine on the screenshot: this problem is not visible to the eye, use the steps to see it.',
);
const MARKED = l(
  'В новых прогонах проблемное место обведено на скриншоте красной рамкой.',
  'У нових прогонах проблемне місце обведене на скриншоті червоною рамкою.',
  'New runs mark the place on the screenshot with a red frame.',
);

export function explain(input: ExplainInput, site?: ExplainSite): Explanation {
  const error = input.error ?? '';
  const title = input.title;
  const base = (site?.baseUrl ?? '').replace(/\/$/, '');
  const def = site?.defaultLanguage ?? 'es';
  const geo = site?.geo;
  const url = (p: string) => `${base}${p}`;
  const home = url(`/${def}`);
  const loggedIn = input.project.endsWith(':auth');
  const entry = (u: string) => (loggedIn ? [LOGIN, open(u, geo)] : [open(u, geo)]);

  const env = environment(error, title, home, geo);
  const game = /^(demo|real spin): (.+?) – (\S+)/.exec(title);
  if (game) return gameFailure(error, game[1] === 'demo', game[2], game[3], home, geo);
  if (env) return env;

  let m: RegExpExecArray | null;

  // Files and scripts: home pages and no-code checks share the same list of problems.
  const problems = diffObjects(error).filter((o) => o.kind);
  const pageUrl =
    /errors on (https?:\/\/\S+)/.exec(error)?.[1] ?? ((m = /^home page \/(\w+)/.exec(title)) ? url(`/${m[1]}`) : home);
  if (problems.length) return pageProblems(problems, pageUrl, entry(pageUrl));

  if ((m = /^home page \/(\w+)/.exec(title))) {
    const status = /Received: (\d{3})/.exec(error)?.[1];
    if (status) return badStatus([`${status} ${pathOf(pageUrl)}`], base, geo);
  }
  if (/^key pages \//.test(title)) return badStatus(diffStrings(error), base, geo);

  if (/unknown URL answers 404/.test(title)) {
    const status = /answered (\d{3})/.exec(error)?.[1] ?? '?';
    const target = /redirects to (\S+)/.exec(error)?.[1];
    const sample = url(`/${def}/no-such-page-123`);
    return {
      cause: 'soft-404',
      likely: 'site',
      title: l(
        'Несуществующая страница не показывает ошибку 404',
        'Неіснуюча сторінка не показує помилку 404',
        'Unknown pages do not return a 404 error',
      ),
      what: l(
        `Если открыть адрес, которого нет, сайт молча ${target ? 'перекидывает на главную' : 'показывает обычную страницу'}. Игрок не понимает, что ссылка битая, а поисковики засчитывают такие адреса как дубли главной (это вредит SEO).`,
        `Якщо відкрити адресу, якої немає, сайт мовчки ${target ? 'перекидає на головну' : 'показує звичайну сторінку'}. Гравець не розуміє, що посилання бите, а пошуковики вважають такі адреси дублями головної (це шкодить SEO).`,
        `An address that does not exist silently ${target ? 'redirects to the home page' : 'shows a regular page'}. Players cannot tell the link is broken, and search engines treat such addresses as duplicates of the home page ("soft 404", harmful for SEO).`,
      ),
      expected: l('Страница «не найдено» с кодом ответа 404', 'Сторінка «не знайдено» з кодом відповіді 404', 'A "not found" page with HTTP status 404'),
      actual: l(
        `Код ответа ${status}${target ? `, переход на ${target}` : ''}`,
        `Код відповіді ${status}${target ? `, перехід на ${target}` : ''}`,
        `HTTP status ${status}${target ? `, redirect to ${target}` : ''}`,
      ),
      steps: [
        open(sample, geo),
        target
          ? l('Посмотрите на адресную строку: вместо ошибки открылась главная', 'Подивіться на адресний рядок: замість помилки відкрилася головна', 'Look at the address bar: the home page opened instead of an error')
          : l('Вместо ошибки открылась обычная страница', 'Замість помилки відкрилася звичайна сторінка', 'A regular page opened instead of an error'),
      ],
      where: [sample],
      found: [],
    };
  }

  if (/^hreflang/.test(title)) {
    const wrong = diffStrings(error);
    if (wrong.length) {
      return {
        cause: `hreflang:${wrong.slice().sort().join('|')}`,
        likely: 'site',
        title: l(
          'Ссылки на языковые версии для поисковиков ошибочны (hreflang)',
          'Посилання на мовні версії для пошуковиків помилкові (hreflang)',
          'Language version links for search engines are wrong (hreflang)',
        ),
        what: l(
          'Теги hreflang есть, но часть из них не работает: языка не хватает или ссылка ведёт не туда. Поисковик может показать игроку страницу на чужом языке. На тех, кто уже на сайте, не влияет.',
          'Теги hreflang є, але частина з них не працює: мови бракує або посилання веде не туди. Пошуковик може показати гравцеві сторінку чужою мовою. На тих, хто вже на сайті, не впливає.',
          'The hreflang tags exist, but some do not work: a language is missing or a link leads to the wrong place. Search engines may show players a page in the wrong language. Players already on the site are not affected.',
        ),
        expected: l('У каждого языка свой тег, и он открывает страницу на этом языке', 'У кожної мови свій тег, і він відкриває сторінку цією мовою', 'Every language has its own tag, and it opens the page in that language'),
        actual: l(wrong.join('; '), wrong.join('; '), wrong.join('; ')),
        steps: [
          open(home, geo),
          l('Нажмите Ctrl+U (исходный код страницы)', 'Натисніть Ctrl+U (код сторінки)', 'Press Ctrl+U (page source)'),
          l('Найдите слово hreflang и откройте адреса из этих тегов', 'Знайдіть слово hreflang і відкрийте адреси з цих тегів', 'Search for "hreflang" and open the addresses from these tags'),
        ],
        where: [home],
        found: wrong,
        screenshot: NOT_VISIBLE,
      };
    }
    return {
      cause: 'hreflang',
      likely: 'site',
      title: l(
        'Поисковики не видят языковые версии сайта (нет hreflang)',
        'Пошуковики не бачать мовні версії сайту (немає hreflang)',
        'Language versions are not declared for search engines (no hreflang tags)',
      ),
      what: l(
        'У сайта несколько языков, но в коде страницы нет тегов hreflang, которые говорят Google, какую версию показывать в какой стране. На игроков не влияет, страдает только поисковая выдача.',
        'Сайт має кілька мов, але в коді сторінки немає тегів hreflang, які кажуть Google, яку версію показувати в якій країні. На гравців не впливає, страждає лише пошукова видача.',
        'The site has several languages, but the page has no hreflang tags that tell Google which version to show in which country. Players are not affected; search results are.',
      ),
      expected: l('Тег <link rel="alternate" hreflang="…"> для каждого языка', 'Тег <link rel="alternate" hreflang="…"> для кожної мови', 'A <link rel="alternate" hreflang="…"> tag for every language'),
      actual: l('Тегов нет или не хватает', 'Тегів немає або бракує', 'The tags are missing or incomplete'),
      steps: [
        open(home, geo),
        l('Нажмите Ctrl+U (исходный код страницы)', 'Натисніть Ctrl+U (код сторінки)', 'Press Ctrl+U (page source)'),
        l('Нажмите Ctrl+F и найдите слово hreflang: его нет', 'Натисніть Ctrl+F і знайдіть слово hreflang: його немає', 'Press Ctrl+F and search for "hreflang": nothing is found'),
      ],
      where: [home],
      found: [],
      screenshot: NOT_VISIBLE,
    };
  }

  if (/^TLS certificate/.test(title)) {
    const until = /expires (\S+)/.exec(error)?.[1]?.slice(0, 10) ?? '?';
    return {
      cause: `tls:${base}`,
      likely: 'site',
      title: l('Скоро закончится сертификат сайта (HTTPS)', 'Скоро закінчиться сертифікат сайту (HTTPS)', 'The HTTPS certificate expires soon'),
      what: l(
        'Когда сертификат закончится, браузеры покажут игрокам предупреждение «Подключение не защищено» вместо сайта.',
        'Коли сертифікат закінчиться, браузери покажуть гравцям попередження «З’єднання не захищене» замість сайту.',
        'After it expires, browsers show players a "connection is not private" warning instead of the site.',
      ),
      expected: l('Действует ещё хотя бы 14 дней', 'Діє ще принаймні 14 днів', 'Valid for at least 14 more days'),
      actual: l(`Действует до ${until}`, `Діє до ${until}`, `Valid until ${until}`),
      steps: [open(home, geo), l('Нажмите на значок слева от адреса → «Сертификат» и посмотрите срок', 'Натисніть на значок ліворуч від адреси → «Сертифікат» і подивіться термін', 'Click the icon left of the address → "Certificate" and check the date')],
      where: [home],
      found: [],
    };
  }

  if (/^mirrors are up/.test(title)) {
    const mirror = /(https?:\/\/\S+) (status|<title>)/.exec(error);
    const at = mirror?.[1] ?? home;
    const down = mirror?.[2] === 'status';
    const got = /Received: "?([^"\n]*)"?/.exec(error)?.[1] ?? '?';
    return {
      cause: `mirror:${at}:${down ? 'down' : 'title'}`,
      likely: 'site',
      title: down
        ? l(`Зеркало ${at} не открывается`, `Дзеркало ${at} не відкривається`, `Mirror ${at} does not open`)
        : l(`На зеркале ${at} открывается другая страница`, `На дзеркалі ${at} відкривається інша сторінка`, `Mirror ${at} shows a different page`),
      what: down
        ? l('Игроки, которые пользуются этим зеркалом, не попадают на сайт.', 'Гравці, які користуються цим дзеркалом, не потрапляють на сайт.', 'Players who use this mirror cannot reach the site.')
        : l('Заголовок страницы зеркала не совпадает с основным сайтом: возможно, там старая версия или заглушка.', 'Заголовок сторінки дзеркала не збігається з основним сайтом: можливо, там стара версія або заглушка.', 'The page title differs from the main site: it may be an old version or a placeholder.'),
      expected: down ? l('Код ответа 200', 'Код відповіді 200', 'HTTP status 200') : l('То же, что на основном сайте', 'Те саме, що на основному сайті', 'Same as on the main site'),
      actual: l(`Получено: ${got}`, `Отримано: ${got}`, `Got: ${got}`),
      steps: [open(`${at}/${def}`, geo), l(`Сравните с ${home}`, `Порівняйте з ${home}`, `Compare with ${home}`)],
      where: [at],
      found: [],
    };
  }

  if ((m = /^visible text is in (\w+)/.exec(title))) {
    const items = diffObjects(error).filter((o) => o.text);
    const pages = uniq(items.map((o) => url(o.page ?? `/${m![1]}`)));
    const name = langName(m[1]);
    const texts = uniq(items.map((o) => o.text));
    const technical = items.length > 0 && items.every((o) => /placeholder|untranslated key/.test(o.problem ?? ''));
    const from = /looks like (\w+)/.exec(items[0]?.problem ?? '')?.[1];
    return {
      cause: `text:${texts.slice().sort().join('|')}`,
      likely: 'site',
      title: technical
        ? l(`На странице виден технический текст: «${short(texts[0])}»`, `На сторінці видно технічний текст: «${short(texts[0])}»`, `Technical text is visible on the page: "${short(texts[0])}"`)
        : l(`Не переведён текст: «${short(texts[0] ?? '')}»`, `Не перекладено текст: «${short(texts[0] ?? '')}»`, `Untranslated text: "${short(texts[0] ?? '')}"`),
      what: technical
        ? l('Игрок видит служебную строку или пустую подстановку вместо нормального текста.', 'Гравець бачить службовий рядок або порожню підстановку замість нормального тексту.', 'Players see a technical string or an empty placeholder instead of normal text.')
        : l(
            `Язык страницы ${name.ru}, а часть текста на другом языке${from ? ` (${langName(from).ru})` : ''}.`,
            `Мова сторінки ${name.uk}, а частина тексту іншою мовою${from ? ` (${langName(from).uk})` : ''}.`,
            `The page language is ${name.en}, but part of the text is in another language${from ? ` (${langName(from).en})` : ''}.`,
          ),
      expected: l(`Весь текст на языке страницы (${name.ru})`, `Увесь текст мовою сторінки (${name.uk})`, `All text in the page language (${name.en})`),
      actual: l(texts.map((x) => `«${x}»`).join(', '), texts.map((x) => `«${x}»`).join(', '), texts.map((x) => `"${x}"`).join(', ')),
      steps: [
        ...entry(pages[0] ?? url(`/${m[1]}`)),
        l(`Нажмите Ctrl+F и найдите: ${texts[0] ?? ''}`, `Натисніть Ctrl+F і знайдіть: ${texts[0] ?? ''}`, `Press Ctrl+F and search for: ${texts[0] ?? ''}`),
      ],
      where: pages,
      found: texts,
      screenshot: MARKED,
    };
  }

  if (/^translation dictionaries/.test(title)) {
    const items = diffObjects(error);
    const found = uniq(items.map((o) => Object.entries(o).filter(([k]) => k !== 'severity').map(([, v]) => v).join(' · ')));
    return {
      cause: `dict:${found.slice().sort().join('|')}`,
      likely: 'site',
      title: l('В переводах сайта не хватает строк', 'У перекладах сайту бракує рядків', 'Some translation strings are missing or broken'),
      what: l(
        'Сайт получает файлы с переводами, и в одном из языков часть строк пустая, отсутствует или сломана. На этих местах игрок увидит пустоту, технический ключ или чужой язык.',
        'Сайт отримує файли з перекладами, і в одній з мов частина рядків порожня, відсутня або зламана. У цих місцях гравець побачить порожнечу, технічний ключ або чужу мову.',
        'The site loads translation files, and in one language some strings are empty, missing or broken. Players will see a blank, a technical key or another language there.',
      ),
      expected: l('Все строки есть во всех языках', 'Усі рядки є в усіх мовах', 'Every string exists in every language'),
      actual: l(`Проблемных строк: ${found.length}`, `Проблемних рядків: ${found.length}`, `Broken strings: ${found.length}`),
      steps: [...entry(home), DEVTOOLS, l('Введите в фильтр: translations, и откройте ответ нужного языка', 'Введіть у фільтр: translations, і відкрийте відповідь потрібної мови', 'Filter by "translations" and open the response for the language')],
      where: [home],
      found,
      screenshot: NOT_VISIBLE,
    };
  }

  if (/^no amount is missing/.test(title)) {
    const found = uniq(diffObjects(error).map((o) => o.context ?? o.code));
    return {
      cause: 'money:no-amount',
      likely: 'site',
      title: l('Показана валюта без суммы', 'Показано валюту без суми', 'A currency is shown without the amount'),
      what: l(
        'В блоке на главной (обычно «последние выигрыши») написана валюта, но самой суммы рядом нет. Такой блок выглядит сломанным.',
        'У блоці на головній (зазвичай «останні виграші») написана валюта, але самої суми поруч немає. Такий блок виглядає зламаним.',
        'A block on the home page (usually "latest winners") shows a currency code but no amount next to it, so it looks broken.',
      ),
      expected: l('Сумма и валюта, например 25.000 COP', 'Сума і валюта, наприклад 25.000 COP', 'Amount and currency, e.g. 25.000 COP'),
      actual: l(found.join('; '), found.join('; '), found.join('; ')),
      steps: [
        ...entry(home),
        l('Прокрутите до блока с выигрышами игроков и посмотрите на суммы', 'Прокрутіть до блоку з виграшами гравців і подивіться на суми', 'Scroll to the block with player wins and look at the amounts'),
      ],
      where: [home],
      found,
      screenshot: MARKED,
    };
  }

  if (/^money amounts use one format/.test(title)) {
    const promo = url(`/${def}/promo`);
    const plain = diffStrings(error);
    const found = plain.length ? plain : uniq([...error.matchAll(/"([^"]*\d[^"]*)"/g)].map((x) => x[1]));
    return {
      cause: 'money:format',
      likely: 'site',
      title: l('Суммы на странице написаны в разном формате', 'Суми на сторінці написані в різному форматі', 'Amounts on one page use different formats'),
      what: l(
        'Часть больших сумм показана без разделителя тысяч или с другим разделителем. Игрок может неверно прочитать сумму.',
        'Частина великих сум показана без роздільника тисяч або з іншим роздільником. Гравець може неправильно прочитати суму.',
        'Some large amounts have no thousands separator or a different one, so players can misread them.',
      ),
      expected: l('Один формат везде, например 184.380 COP', 'Один формат скрізь, наприклад 184.380 COP', 'One format everywhere, e.g. 184.380 COP'),
      actual: l(found.join('; '), found.join('; '), found.join('; ')),
      steps: [...entry(promo), l(`Нажмите Ctrl+F и найдите: ${found[0] ?? ''}`, `Натисніть Ctrl+F і знайдіть: ${found[0] ?? ''}`, `Press Ctrl+F and search for: ${found[0] ?? ''}`)],
      where: [promo],
      found,
      screenshot: MARKED,
    };
  }

  if (/^offers match the account currency/.test(title)) {
    const promo = url(`/${def}/promo`);
    const items = diffObjects(error);
    const wrong = /is in (\w{3})|shows (\w{3})/.exec(items.map((i) => i.problem).join(' '));
    const cur = wrong?.[1] ?? wrong?.[2];
    const onlyCurrency = items.length > 0 && items.every((i) => /currency/.test(i.problem ?? ''));
    const found = uniq(items.map((i) => `${i.title?.replace(/\s+/g, ' ')} (id ${i.id})${onlyCurrency ? '' : `: ${i.problem}`}`));
    const own = site?.currency ?? '';
    return {
      cause: onlyCurrency ? `offers:currency:${cur}` : `offers:${found.slice().sort().join('|')}`,
      likely: 'site',
      title: onlyCurrency
        ? l(`Бонусы в чужой валюте: ${cur} вместо ${own}`, `Бонуси в чужій валюті: ${cur} замість ${own}`, `Bonus offers in the wrong currency: ${cur} instead of ${own}`)
        : l('Ошибки в бонусных предложениях', 'Помилки в бонусних пропозиціях', 'Bonus offers contain errors'),
      what: onlyCurrency
        ? l(
            `Счёт игрока в ${own}, а на странице бонусов ему предлагают бонусы в ${cur}. Непонятно, сколько он получит и получит ли вообще.`,
            `Рахунок гравця в ${own}, а на сторінці бонусів йому пропонують бонуси в ${cur}. Незрозуміло, скільки він отримає й чи отримає взагалі.`,
            `The account is in ${own}, but the bonus page offers bonuses in ${cur}. It is unclear how much the player gets, if anything.`,
          )
        : l('Предложения пришли с ошибками: истёкший срок, дубли, пустые поля или неверные суммы.', 'Пропозиції прийшли з помилками: минулий термін, дублі, порожні поля або неправильні суми.', 'The offers have errors: expired, duplicated, with empty fields or wrong amounts.'),
      expected: onlyCurrency ? l(`Все бонусы в ${own}`, `Усі бонуси в ${own}`, `All offers in ${own}`) : l('Предложения без ошибок', 'Пропозиції без помилок', 'Offers without errors'),
      actual: l(`Предложений с ошибкой: ${found.length}`, `Пропозицій з помилкою: ${found.length}`, `Wrong offers: ${found.length}`),
      steps: [LOGIN, open(promo, geo), l('Найдите предложения из списка «Что найдено»', 'Знайдіть пропозиції зі списку «Що знайдено»', 'Find the offers listed under "Found"')],
      where: [promo],
      found,
    };
  }

  if (/^"available" counter/.test(title)) {
    const promo = url(`/${def}/promo`);
    const n = /counter says (\S+), API has (\d+)/.exec(error);
    return {
      cause: 'offers:counter',
      likely: n ? 'site' : 'check',
      title: l('Счётчик доступных бонусов показывает неверное число', 'Лічильник доступних бонусів показує неправильне число', 'The counter of available bonuses is wrong'),
      what: l('Число рядом со словом «доступно» не совпадает с количеством бонусов, которые сайт получил.', 'Число поруч зі словом «доступно» не збігається з кількістю бонусів, які сайт отримав.', 'The number next to "available" differs from the number of offers the site received.'),
      expected: l(n?.[2] ?? 'верное число', n?.[2] ?? 'правильне число', n?.[2] ?? 'the right number'),
      actual: l(n?.[1] ?? 'счётчик не найден', n?.[1] ?? 'лічильник не знайдено', n?.[1] ?? 'counter not found'),
      steps: [LOGIN, open(promo, geo), l('Сравните счётчик с числом карточек бонусов', 'Порівняйте лічильник із кількістю карток бонусів', 'Compare the counter with the number of bonus cards')],
      where: [promo],
      found: [],
    };
  }

  if (/^header balance equals/.test(title)) {
    const n = /header shows "([^"]*)", API available = (\S+)/.exec(error);
    return {
      cause: 'balance:header',
      likely: n ? 'site' : 'check',
      title: l('Баланс в шапке сайта не совпадает с реальным', 'Баланс у шапці сайту не збігається з реальним', 'The balance in the header differs from the real one'),
      what: l('Сумма вверху страницы отличается от той, которую сайту вернул кошелёк игрока.', 'Сума вгорі сторінки відрізняється від тієї, яку сайту повернув гаманець гравця.', 'The amount at the top of the page differs from what the player wallet returned to the site.'),
      expected: l(n?.[2] ?? 'как в кошельке', n?.[2] ?? 'як у гаманці', n?.[2] ?? 'same as the wallet'),
      actual: l(n?.[1] ?? '—', n?.[1] ?? '—', n?.[1] ?? '—'),
      steps: [LOGIN, open(home, geo), l('Сравните баланс в шапке с балансом в личном кабинете', 'Порівняйте баланс у шапці з балансом в особистому кабінеті', 'Compare the header balance with the one in the account page')],
      where: [home],
      found: [],
    };
  }

  // No-code checks from the UI.
  if ((m = /^check: (.+?)(?: \[(\w+)\])?$/.exec(title))) {
    const name = m[1];
    const must = /page must (not )?contain "([^"]*)"/.exec(error);
    const slow = /load time, s \(limit (\S+)\)/.exec(error);
    const sel = /visible: (.+)/.exec(error)?.[1];
    const got = /Received:\s+"?([\d.]+)/.exec(error)?.[1];
    const actual = must
      ? must[1]
        ? l(`На странице есть текст «${must[2]}»`, `На сторінці є текст «${must[2]}»`, `The page contains "${must[2]}"`)
        : l(`На странице нет текста «${must[2]}»`, `На сторінці немає тексту «${must[2]}»`, `The page does not contain "${must[2]}"`)
      : slow
        ? l(`Страница грузилась ${got ?? '?'} с (лимит ${slow[1]} с)`, `Сторінка завантажувалась ${got ?? '?'} с (ліміт ${slow[1]} с)`, `The page took ${got ?? '?'} s to load (limit ${slow[1]} s)`)
        : sel
          ? l(`На странице не видно элемента ${sel}`, `На сторінці не видно елемента ${sel}`, `Element ${sel} is not visible`)
          : l(`Код ответа страницы: ${got ?? '?'}`, `Код відповіді сторінки: ${got ?? '?'}`, `The page answered with status ${got ?? '?'}`);
    return {
      cause: `check:${name}:${actual.en.replace(/[\d.]+ s/, 's')}`,
      likely: slow ? 'env' : 'check',
      title: l(`${name}: ${actual.ru}`, `${name}: ${actual.uk}`, `${name}: ${actual.en}`),
      what: slow
        ? l('Страница открылась, но медленно. Через резидентский прокси это обычное дело, проверьте скорость в своём браузере.', 'Сторінка відкрилась, але повільно. Через резидентський проксі це звична річ, перевірте швидкість у своєму браузері.', 'The page opened slowly. This is common through a residential proxy: check the speed in your own browser.')
        : l('Не выполнено условие проверки, добавленной в разделе «Тесты».', 'Не виконано умову перевірки, доданої в розділі «Тести».', 'A condition of a check added on the Tests page is not met.'),
      expected: l('Все условия проверки выполнены', 'Усі умови перевірки виконані', 'All conditions of the check are met'),
      actual,
      steps: entry(m[2] ? url(`/${m[2]}`) : home),
      where: [],
      found: [],
    };
  }

  return {
    cause: `other:${title}`,
    likely: 'check',
    title: l(`Проверка не прошла: ${title}`, `Перевірка не пройшла: ${title}`, `Check failed: ${title}`),
    what: l(
      'Для этой проверки нет готового описания. Посмотрите скриншот и технические детали ниже или запустите её ещё раз.',
      'Для цієї перевірки немає готового опису. Подивіться скриншот і технічні деталі нижче або запустіть її ще раз.',
      'There is no prepared description for this check. Look at the screenshot and the technical details, or run it again.',
    ),
    expected: l('Проверка проходит', 'Перевірка проходить', 'The check passes'),
    actual: l(headline(error), headline(error), headline(error)),
    steps: base ? entry(home) : [],
    where: [],
    found: [],
  };
}

const short = (s = '') => (s.length > 60 ? `${s.slice(0, 57)}…` : s);
const headline = (e: string) => e.split('\n').map((x) => x.trim()).find(Boolean)?.slice(0, 200) ?? '—';

/** Failures that say nothing about the site: network, proxy, lost session, the bot's own hiccups. */
function environment(error: string, title: string, home: string, geo?: string): Explanation | undefined {
  const make = (cause: string, t: L, what: L, expected: L, actual: L): Explanation => ({
    cause: `env:${cause}`,
    likely: 'env',
    title: t,
    what,
    expected,
    actual,
    steps: [
      open(home, geo),
      l('Если страница открывается нормально, это не баг сайта: нажмите «Запустить снова»', 'Якщо сторінка відкривається нормально, це не баг сайту: натисніть «Запустити знову»', 'If the page opens normally, it is not a site bug: press "Run again"'),
    ],
    where: [],
    found: [],
  });
  if (/session expired\?|Not logged in/i.test(error)) {
    return make(
      'session',
      l('Бот не вошёл в тестовый аккаунт', 'Бот не увійшов у тестовий акаунт', 'The bot is not logged in to the test account'),
      l('Сохранённый вход устарел, поэтому проверки внутри аккаунта не выполнились. Нужно войти заново.', 'Збережений вхід застарів, тому перевірки всередині акаунта не виконалися. Треба увійти знову.', 'The saved login has expired, so checks inside the account could not run. Log in again.'),
      l('Бот видит баланс аккаунта', 'Бот бачить баланс акаунта', 'The bot sees the account balance'),
      l('Сайт не вернул баланс', 'Сайт не повернув баланс', 'The site returned no balance'),
    );
  }
  if (/net::ERR_CERT_/i.test(error)) {
    return make(
      'cert',
      l('Прокси подменил защищённое соединение', 'Проксі підмінив захищене з’єднання', 'The proxy interfered with the secure connection'),
      l(
        'Один из IP-адресов прокси подставил чужой сертификат, и браузер отказался открывать сайт. Если у вас сайт открывается без предупреждения, сам сайт ни при чём. Если такое повторяется, смените IP или провайдера прокси: через такой адрес нельзя входить в аккаунт.',
        'Одна з IP-адрес проксі підставила чужий сертифікат, і браузер відмовився відкривати сайт. Якщо у вас сайт відкривається без попередження, сам сайт ні до чого. Якщо таке повторюється, змініть IP або провайдера проксі: через таку адресу не можна входити в акаунт.',
        'One of the proxy IP addresses presented a foreign certificate, so the browser refused to open the site. If the site opens for you without a warning, the site is fine. If it repeats, change the IP or the proxy provider, and do not log in through such an address.',
      ),
      l('Настоящий сертификат сайта', 'Справжній сертифікат сайту', 'The genuine certificate of the site'),
      l(headline(error), headline(error), headline(error)),
    );
  }
  if (/net::ERR_(PROXY|TUNNEL)|ERR_INVALID_AUTH/i.test(error)) {
    return make(
      'proxy',
      l('Не работает прокси', 'Не працює проксі', 'The proxy does not work'),
      l('Бот не смог выйти в интернет через прокси: он отключён, закончился трафик или неверный пароль.', 'Бот не зміг вийти в інтернет через проксі: він вимкнений, закінчився трафік або неправильний пароль.', 'The bot could not connect through the proxy: it is down, out of traffic or the password is wrong.'),
      l('Прокси отвечает', 'Проксі відповідає', 'The proxy responds'),
      l(headline(error), headline(error), headline(error)),
    );
  }
  const slow =
    /net::ERR_|ECONNRESET|ETIMEDOUT|socket hang up|Timeout \d+ms exceeded|Test timeout|exceeded the test timeout|context was destroyed|TLS timeout|No successful JSON response/i.test(error) ||
    (/^home page/.test(title) && /toHaveAttribute/.test(error));
  if (!slow) return undefined;
  return make(
    'slow',
    l('Страница не успела загрузиться у бота', 'Сторінка не встигла завантажитися в бота', 'The page did not load in time for the bot'),
    l(
      'Бот не дождался загрузки и не смог ничего проверить. Чаще всего виноват медленный прокси. Скриншот сделан позже, поэтому на нём страница может быть уже загружена.',
      'Бот не дочекався завантаження й не зміг нічого перевірити. Найчастіше винен повільний проксі. Скриншот зроблено пізніше, тому на ньому сторінка може бути вже завантажена.',
      'The bot gave up waiting and could not check anything. Most often the proxy is slow. The screenshot is taken later, so the page may look loaded on it.',
    ),
    l('Страница загружается вовремя', 'Сторінка завантажується вчасно', 'The page loads in time'),
    l('Загрузка заняла слишком много времени или оборвалась', 'Завантаження тривало надто довго або обірвалося', 'Loading took too long or was interrupted'),
  );
}

function pageProblems(items: Record<string, string>[], pageUrl: string, entry: L[]): Explanation {
  const missing = uniq(items.filter((i) => i.kind === 'http-error' || i.kind === 'request-failed').map((i) => i.url).filter(Boolean));
  const scripts = uniq(items.filter((i) => i.kind === 'page-error').map((i) => i.text));
  // The browser logs every missing file to the console as well: do not count it twice.
  const logs = uniq(items.filter((i) => i.kind === 'console-error' && !missing.includes(i.url)).map((i) => i.text));
  const keys = [...missing.map(pathOf), ...scripts, ...logs].sort().join('|');

  if (missing.length) {
    const names = uniq(missing.map(fileOf));
    const fonts = missing.every((u) => /\.(woff2?|ttf|otf)$/i.test(pathOf(u)));
    const images = missing.every((u) => /\.(png|jpe?g|webp|avif|svg|gif)$/i.test(pathOf(u)));
    const codes = uniq(items.filter((i) => i.kind === 'http-error').map((i) => i.text));
    const code = codes.join(', ') || items.find((i) => i.kind === 'request-failed')?.text || '?';
    const kind = fonts ? l('файл шрифта', 'файл шрифту', 'font file') : images ? l('картинка', 'картинка', 'image') : l('файл или запрос', 'файл або запит', 'file or request');
    return {
      cause: `files:${keys}`,
      likely: 'site',
      title: l(
        `Не загружается ${kind.ru}: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` и ещё ${names.length - 2}` : ''}`,
        `Не завантажується ${kind.uk}: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` і ще ${names.length - 2}` : ''}`,
        `A ${kind.en} fails to load: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`,
      ),
      what: fonts
        ? l(
            'Сама страница открывается. Но она просит у сервера файл шрифта, которого там нет, и текст с этим шрифтом показывается запасным. Мелкий баг: игроку почти незаметен, но ошибка возникает при каждом открытии страницы.',
            'Сама сторінка відкривається. Але вона просить у сервера файл шрифту, якого там немає, і текст із цим шрифтом показується запасним. Дрібний баг: гравцеві майже непомітний, але помилка виникає щоразу при відкритті сторінки.',
            'The page itself opens, but it asks the server for a font file that does not exist, so text in that font falls back to another one. Minor: barely visible to players, but the error happens on every page load.',
          )
        : l(
            'Сама страница открывается, но один или несколько её запросов к серверу заканчиваются ошибкой. Часть содержимого может не показываться или не работать.',
            'Сама сторінка відкривається, але один або кілька її запитів до сервера закінчуються помилкою. Частина вмісту може не показуватись або не працювати.',
            'The page itself opens, but one or more of its requests to the server fail. Some content may be missing or not work.',
          ),
      expected: l('Все файлы страницы загружаются (код 200)', 'Усі файли сторінки завантажуються (код 200)', 'All files of the page load (status 200)'),
      actual: l(`Сервер отвечает: ${code}`, `Сервер відповідає: ${code}`, `The server answers: ${code}`),
      steps: [
        ...(entry.length > 1 ? entry : []),
        l(`Откройте сам файл: ${missing[0]}`, `Відкрийте сам файл: ${missing[0]}`, `Open the file itself: ${missing[0]}`),
        l('Вместо файла будет ошибка', 'Замість файлу буде помилка', 'An error is shown instead of the file'),
        l(
          `Или: откройте ${pageUrl}, нажмите F12 → Network, обновите страницу. Файл ${names[0]} будет красным`,
          `Або: відкрийте ${pageUrl}, натисніть F12 → Network, оновіть сторінку. Файл ${names[0]} буде червоним`,
          `Or: open ${pageUrl}, press F12 → Network, reload the page. ${names[0]} is shown in red`,
        ),
      ],
      where: [pageUrl],
      found: missing,
      screenshot: NOT_VISIBLE,
    };
  }
  const list = [...scripts, ...logs];
  return {
    cause: `js:${keys}`,
    likely: scripts.length ? 'site' : 'check',
    title: l(`Ошибка в скриптах страницы: ${short(list[0])}`, `Помилка у скриптах сторінки: ${short(list[0])}`, `Script error on the page: ${short(list[0])}`),
    what: l(
      'Страница открывается, но её код выдаёт ошибку. Из-за этого какая-то кнопка или блок может не работать. Пощёлкайте страницу: если всё работает, важность низкая.',
      'Сторінка відкривається, але її код видає помилку. Через це якась кнопка або блок може не працювати. Поклацайте сторінку: якщо все працює, важливість низька.',
      'The page opens, but its code throws an error, so a button or block may not work. Click around: if everything works, the severity is low.',
    ),
    expected: l('Нет ошибок в консоли браузера', 'Немає помилок у консолі браузера', 'No errors in the browser console'),
    actual: l(list[0], list[0], list[0]),
    steps: [...entry, l('Нажмите F12 → вкладка «Console» (Консоль) и обновите страницу: ошибка будет красной', 'Натисніть F12 → вкладка «Console» (Консоль) та оновіть сторінку: помилка буде червоною', 'Press F12 → "Console" tab and reload the page: the error is shown in red')],
    where: [pageUrl],
    found: list,
    screenshot: NOT_VISIBLE,
  };
}

/** Pages that answer 200 only because the site sends the visitor to the home page. */
function missingPages(bad: string[], base: string, geo?: string): Explanation {
  const paths = bad.map((b) => b.split(' → ')[0]);
  const where = paths.map((p) => `${base}${p}`);
  return {
    cause: `missing:${uniq(paths.map((p) => p.replace(/^\/\w{2}(?=\/)/, ''))).sort().join('|')}`,
    likely: 'site',
    title: l(`Вместо страницы открывается главная: ${paths[0]}`, `Замість сторінки відкривається головна: ${paths[0]}`, `The home page opens instead of ${paths[0]}`),
    what: l(
      'Похоже, страницы больше нет: сайт молча перекидывает на главную. Игрок не попадает туда, куда шёл.',
      'Схоже, сторінки більше немає: сайт мовчки перекидає на головну. Гравець не потрапляє туди, куди йшов.',
      'The page seems to be gone: the site silently redirects to the home page. Players do not get where they were going.',
    ),
    expected: l('Открывается сама страница', 'Відкривається сама сторінка', 'The page itself opens'),
    actual: l('Открывается главная', 'Відкривається головна', 'The home page opens'),
    steps: where.slice(0, 3).map((u) => open(u, geo)),
    where,
    found: bad,
  };
}

function badStatus(bad: string[], base: string, geo?: string): Explanation {
  if (bad.length && bad.every((b) => b.endsWith('(home page)'))) return missingPages(bad, base, geo);
  const pages = bad.map((b) => /^(\d{3}) (.+)$/.exec(b)).filter((x): x is RegExpExecArray => !!x);
  const where = pages.map((p) => `${base}${p[2]}`);
  const blocked = pages.length > 0 && pages.every((p) => p[1] === '403' || p[1] === '429');
  return {
    cause: `status:${pages.map((p) => `${p[1]} ${p[2].replace(/^\/\w{2}(?=\/|$)/, '')}`).sort().join('|')}`,
    likely: blocked ? 'env' : 'site',
    title: blocked
      ? l('Сайт не пустил бота (доступ ограничен)', 'Сайт не пустив бота (доступ обмежено)', 'The site refused the bot (access restricted)')
      : l(`Страница не открывается: ${pages[0]?.[2] ?? ''}`, `Сторінка не відкривається: ${pages[0]?.[2] ?? ''}`, `A page does not open: ${pages[0]?.[2] ?? ''}`),
    what: blocked
      ? l('Сработала защита сайта или ограничение по стране. Проверьте, что прокси из нужной страны.', 'Спрацював захист сайту або обмеження за країною. Перевірте, що проксі з потрібної країни.', 'Site protection or a country restriction was triggered. Check that the proxy is in the right country.')
      : l('По этим адресам вместо страницы приходит ошибка сервера.', 'За цими адресами замість сторінки приходить помилка сервера.', 'These addresses return a server error instead of the page.'),
    expected: l('Код ответа 200', 'Код відповіді 200', 'HTTP status 200'),
    actual: l(bad.join('; '), bad.join('; '), bad.join('; ')),
    steps: where.slice(0, 3).map((u) => open(u, geo)),
    where,
    found: bad,
  };
}

function gameFailure(error: string, demo: boolean, provider: string, slug: string, home: string, geo?: string): Explanation {
  const name = `${provider} (${slug})`;
  const page = `${home}/casino/slots/game/${slug}`;
  const base = {
    where: [page],
    found: [],
    steps: [
      ...(demo ? [] : [LOGIN]),
      open(page, geo),
      demo ? l('Нажмите «Demo»', 'Натисніть «Demo»', 'Press "Demo"') : l('Нажмите «Играть»', 'Натисніть «Грати»', 'Press "Play"'),
      l('Подождите до минуты и попробуйте сделать спин', 'Почекайте до хвилини й спробуйте зробити спін', 'Wait up to a minute and try to spin'),
    ],
  };
  if (/the game froze the page/.test(error)) {
    return {
      ...base,
      cause: `game:${slug}:frozen`,
      likely: 'env',
      title: l(`Игра подвесила страницу: ${name}`, `Гра підвісила сторінку: ${name}`, `The game froze the page: ${name}`),
      what: l(
        'После запуска игры страница перестала отвечать боту. Причиной может быть сама игра, медленный прокси или слабый сервер бота. Откройте игру вручную на обычном телефоне: если страница зависает и там, это баг.',
        'Після запуску гри сторінка перестала відповідати боту. Причиною може бути сама гра, повільний проксі або слабкий сервер бота. Відкрийте гру вручну на звичайному телефоні: якщо сторінка зависає й там, це баг.',
        'After the game started, the page stopped answering the bot. The game itself, a slow proxy or a weak bot server may be the reason. Open the game by hand on an ordinary phone: if the page hangs there too, it is a bug.',
      ),
      expected: l('Страница отвечает, пока идёт игра', 'Сторінка відповідає, поки триває гра', 'The page responds while the game runs'),
      actual: l('Страница не отвечает', 'Сторінка не відповідає', 'The page does not respond'),
    };
  }
  if (/says the game is unavailable/.test(error)) {
    return {
      ...base,
      cause: `game:${slug}:unavailable`,
      likely: 'site',
      title: l(`Игра недоступна: ${name}`, `Гра недоступна: ${name}`, `Game is unavailable: ${name}`),
      what: l('Страница игры открывается, но на ней написано, что игра недоступна.', 'Сторінка гри відкривається, але на ній написано, що гра недоступна.', 'The game page opens but says that the game is unavailable.'),
      expected: l('Игра запускается', 'Гра запускається', 'The game starts'),
      actual: l('Сообщение «недоступна»', 'Повідомлення «недоступна»', 'An "unavailable" message'),
    };
  }
  if (/wallet did not change|header balance after the spin/.test(error)) {
    return {
      ...base,
      cause: `game:${slug}:wallet`,
      likely: 'check',
      title: l(`После спина баланс неверный: ${name}`, `Після спіна баланс неправильний: ${name}`, `Wrong balance after a spin: ${name}`),
      what: l('Спин прошёл, но баланс не изменился или шапка показывает не ту сумму.', 'Спін пройшов, але баланс не змінився або шапка показує не ту суму.', 'The spin went through, but the balance did not change or the header shows a wrong amount.'),
      expected: l('Баланс меняется на ставку или выигрыш', 'Баланс змінюється на ставку або виграш', 'The balance changes by the bet or the win'),
      actual: l(headline(error), headline(error), headline(error)),
    };
  }
  if (/asks to log in to play/.test(error)) {
    return {
      ...base,
      cause: 'game:login-window',
      likely: 'check',
      title: l('Демо-игра прерывается окном «Войдите в аккаунт»', 'Демо-гра переривається вікном «Увійдіть в акаунт»', 'The demo game is interrupted by a "log in" window'),
      what: l(
        'Демо запускается, но поверх игры появляется окно с просьбой войти. Если так задумано, это не баг. Если демо должно работать без входа, отправьте платформе.',
        'Демо запускається, але поверх гри з’являється вікно з проханням увійти. Якщо так задумано, це не баг. Якщо демо має працювати без входу, надішліть платформі.',
        'The demo starts, but a window asking to log in covers the game. If this is intended, it is not a bug. If the demo must work without an account, report it.',
      ),
      expected: l('В демо можно играть без входа', 'У демо можна грати без входу', 'The demo can be played without logging in'),
      actual: l('Поверх игры окно с просьбой войти', 'Поверх гри вікно з проханням увійти', 'A window asking to log in covers the game'),
    };
  }
  if (/closed by itself/.test(error)) {
    return {
      ...base,
      cause: `game:${slug}:closed`,
      likely: 'check',
      title: l(`Игра закрылась сама: ${name}`, `Гра закрилася сама: ${name}`, `The game closed by itself: ${name}`),
      what: l(
        'Игра открылась, а потом исчезла, и вернулась страница с кнопкой «Demo». Проверьте руками: если у вас игра не закрывается, причина в медленном прокси.',
        'Гра відкрилася, а потім зникла, і повернулася сторінка з кнопкою «Demo». Перевірте руками: якщо у вас гра не закривається, причина в повільному проксі.',
        'The game opened and then disappeared, returning to the page with the "Demo" button. Check by hand: if it stays open for you, the slow proxy is the reason.',
      ),
      expected: l('Игра остаётся открытой', 'Гра залишається відкритою', 'The game stays open'),
      actual: l('Игра исчезла со страницы', 'Гра зникла зі сторінки', 'The game disappeared from the page'),
    };
  }
  const spin = /reels did not change/.test(error);
  const tap = /did not react to a tap/.test(error);
  return {
    ...base,
    cause: `game:${slug}:${spin ? 'spin' : 'load'}`,
    likely: spin || tap ? 'check' : 'env',
    title: spin
      ? l(`Не крутятся барабаны: ${name}`, `Не крутяться барабани: ${name}`, `Reels do not spin: ${name}`)
      : l(`Игра не загрузилась у бота: ${name}`, `Гра не завантажилася в бота: ${name}`, `The game did not load for the bot: ${name}`),
    what: spin
      ? l('Игра открылась, но после нажатия на спин картинка не изменилась. Возможно, бот промахнулся мимо кнопки.', 'Гра відкрилась, але після натискання на спін картинка не змінилась. Можливо, бот не влучив у кнопку.', 'The game opened, but nothing changed after pressing spin. The bot may have missed the button.')
      : l(
          'Игра не запустилась за отведённое время. Через медленный прокси такое бывает и с исправной игрой, поэтому сначала проверьте руками. Это баг, только если игра не запускается и у вас.',
          'Гра не запустилася за відведений час. Через повільний проксі таке буває і зі справною грою, тому спершу перевірте руками. Це баг, лише якщо гра не запускається й у вас.',
          'The game did not start in the time allowed. Through a slow proxy this happens to healthy games too, so check by hand first. It is a bug only if the game does not start for you either.',
        ),
    expected: l('Игра загружается и реагирует на нажатия', 'Гра завантажується й реагує на натискання', 'The game loads and reacts to taps'),
    actual: spin
      ? l('Картинка не меняется', 'Картинка не змінюється', 'The picture does not change')
      : l('Экран загрузки или пустой экран', 'Екран завантаження або порожній екран', 'A loading screen or an empty screen'),
  };
}

// ---------- grouping ----------

/** One explanation for several failures with the same cause. */
export function mergeExplanations(list: Explanation[]): Explanation {
  return { ...list[0], where: uniq(list.flatMap((e) => e.where)), found: uniq(list.flatMap((e) => e.found)) };
}

export function groupByCause<T extends { explain?: Explanation; id: string }>(tests: T[]): { key: string; explain?: Explanation; tests: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const t of tests) {
    const key = t.explain?.cause ?? t.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  return [...groups].map(([key, items]) => {
    const ex = items.map((i) => i.explain).filter((e): e is Explanation => !!e);
    return { key, explain: ex.length ? mergeExplanations(ex) : undefined, tests: items };
  });
}

// ---------- texts ----------

const W = {
  what: l('Что не так', 'Що не так', 'What is wrong'),
  where: l('Где', 'Де', 'Where'),
  found: l('Что найдено', 'Що знайдено', 'Found'),
  steps: l('Как проверить', 'Як перевірити', 'Steps to reproduce'),
  expected: l('Должно быть', 'Має бути', 'Expected result'),
  actual: l('На самом деле', 'Насправді', 'Actual result'),
};

/** Plain-text description, for bug descriptions, Excel and PDF. */
export function explanationText(e: Explanation, lang: ULang): string {
  const list = (a: string[]) => a.slice(0, 15).map((x) => `- ${x}`).join('\n') + (a.length > 15 ? '\n- …' : '');
  return [
    e.what[lang],
    e.where.length ? `${W.where[lang]}:\n${list(e.where)}` : '',
    e.found.length ? `${W.found[lang]}:\n${list(e.found)}` : '',
    `${W.steps[lang]}:\n${e.steps.map((s, i) => `${i + 1}. ${s[lang]}`).join('\n')}`,
    `${W.expected[lang]}: ${e.expected[lang]}`,
    `${W.actual[lang]}: ${e.actual[lang]}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Ready-to-paste ticket for the platform's support, always in English. */
export function vendorReport(e: Explanation, extra: { title?: string; seen?: string } = {}): string {
  return [`Title: ${extra.title ?? e.title.en}`, explanationText(e, 'en'), extra.seen ? `Last seen: ${extra.seen}` : ''].filter(Boolean).join('\n\n');
}
