// Council: specialties, temperaments and other choices, in every interface language.
// Author: Vugar Safarzada

export const AUTHOR = 'Vugar Safarzada';
export const LANGS = [
  { id: 'az', label: 'Azərbaycanca', english: 'Azerbaijani', locale: 'az-AZ' },
  { id: 'en', label: 'English', english: 'English', locale: 'en-GB' },
  { id: 'ru', label: 'Русский', english: 'Russian', locale: 'ru-RU' },
];

const l = (az, en, ru) => ({ az, en, ru });
const spec = (id, group, icon, label, focus, ...queries) => ({ id, group, icon, label, focus, queries });

export const GROUPS = {
  tech: l('Texnologiya', 'Technology', 'Технологии'),
  design: l('Dizayn və media', 'Design and media', 'Дизайн и медиа'),
  business: l('Biznes', 'Business', 'Бизнес'),
  life: l('Elm və həyat', 'Science and life', 'Наука и жизнь'),
};

/** `queries` are the English search phrases used against the public skills catalogue. */
export const SPECIALTIES = [
  spec('frontend', 'tech', 'code-xml', l('Frontend', 'Frontend', 'Фронтенд'), l('Brauzer interfeysləri, performans, əlçatanlıq', 'Browser interfaces, performance, accessibility', 'Интерфейсы, производительность, доступность'), 'frontend design', 'web performance accessibility'),
  spec('backend', 'tech', 'server', l('Backend', 'Backend', 'Бэкенд'), l('API, arxitektura, etibarlılıq', 'APIs, architecture, reliability', 'API, архитектура, надёжность'), 'backend architecture', 'api design'),
  spec('mobile', 'tech', 'smartphone', l('Mobil proqramlaşdırma', 'Mobile development', 'Мобильная разработка'), l('iOS, Android, React Native', 'iOS, Android, React Native', 'iOS, Android, React Native'), 'mobile app development', 'react native best practices'),
  spec('data', 'tech', 'database', l('Data və analitika', 'Data and analytics', 'Данные и аналитика'), l('Data modeli, SQL, ölçmə', 'Data models, SQL, measurement', 'Модели данных, SQL, метрики'), 'data analysis', 'sql database design'),
  spec('ai', 'tech', 'brain-circuit', l('Süni intellekt', 'Artificial intelligence', 'Искусственный интеллект'), l('LLM, agentlər, qiymətləndirmə', 'LLMs, agents, evaluation', 'LLM, агенты, оценка качества'), 'llm application prompt engineering', 'ai agents'),
  spec('security', 'tech', 'shield-check', l('Təhlükəsizlik', 'Security', 'Безопасность'), l('Risk, zəifliklər, məxfilik', 'Risk, vulnerabilities, privacy', 'Риски, уязвимости, приватность'), 'security review', 'threat modeling'),
  spec('devops', 'tech', 'cloud', l('DevOps', 'DevOps', 'DevOps'), l('Deploy, monitorinq, bulud xərcləri', 'Deployment, monitoring, cloud costs', 'Деплой, мониторинг, расходы на облако'), 'devops deployment', 'kubernetes infrastructure'),
  spec('qa', 'tech', 'bug', l('Test və keyfiyyət', 'Testing and quality', 'Тестирование и качество'), l('Test strategiyası, kənar hallar', 'Test strategy, edge cases', 'Стратегия тестов, крайние случаи'), 'testing strategy', 'qa test plan'),
  spec('uiux', 'design', 'layout-dashboard', l('UI/UX dizayn', 'UI/UX design', 'UI/UX дизайн'), l('İstifadəçi axınları, interfeys', 'User flows, interfaces', 'Сценарии, интерфейсы'), 'ui ux design', 'design critique'),
  spec('brand', 'design', 'palette', l('Brend dizaynı', 'Brand design', 'Бренд-дизайн'), l('Kimlik, loqo, vizual dil', 'Identity, logo, visual language', 'Айдентика, логотип, визуальный язык'), 'brand identity design', 'brand guidelines'),
  spec('video', 'design', 'clapperboard', l('Video və ssenari', 'Video and scripts', 'Видео и сценарии'), l('Hekayə, kadr, montaj', 'Story, framing, editing', 'История, кадр, монтаж'), 'video script storyboard', 'video production'),
  spec('copy', 'design', 'feather', l('Mətn yazarlığı', 'Copywriting', 'Копирайтинг'), l('Başlıq, ton, inandırma', 'Headlines, tone, persuasion', 'Заголовки, тон, убеждение'), 'copywriting', 'editing writing'),
  spec('product', 'business', 'target', l('Məhsul idarəçiliyi', 'Product management', 'Управление продуктом'), l('Prioritet, yol xəritəsi, ehtiyac', 'Priorities, roadmap, needs', 'Приоритеты, план, потребности'), 'product management', 'product roadmap prioritization'),
  spec('marketing', 'business', 'megaphone', l('Marketinq', 'Marketing', 'Маркетинг'), l('Auditoriya, kanal, kampaniya', 'Audience, channels, campaigns', 'Аудитория, каналы, кампании'), 'marketing strategy', 'launch strategy'),
  spec('sales', 'business', 'handshake', l('Satış', 'Sales', 'Продажи'), l('Təklif, danışıq, müştəri', 'Offers, negotiation, customers', 'Предложение, переговоры, клиенты'), 'sales enablement', 'sales outreach'),
  spec('finance', 'business', 'coins', l('Maliyyə', 'Finance', 'Финансы'), l('Büdcə, gəlir modeli, risk', 'Budget, revenue model, risk', 'Бюджет, модель дохода, риск'), 'financial modeling', 'pricing strategy'),
  spec('law', 'business', 'scale', l('Hüquq', 'Law', 'Право'), l('Müqavilə, uyğunluq, məsuliyyət', 'Contracts, compliance, liability', 'Договоры, соответствие, ответственность'), 'legal contract review', 'compliance'),
  spec('startup', 'business', 'rocket', l('Startap strategiyası', 'Startup strategy', 'Стратегия стартапа'), l('Bazar, MVP, investor', 'Market, MVP, investors', 'Рынок, MVP, инвесторы'), 'startup validation', 'business strategy'),
  spec('psychology', 'life', 'brain', l('Psixologiya', 'Psychology', 'Психология'), l('Davranış, motivasiya, qərar', 'Behaviour, motivation, decisions', 'Поведение, мотивация, решения'), 'behavioral psychology', 'decision making'),
  spec('health', 'life', 'heart-pulse', l('Səhiyyə', 'Healthcare', 'Здравоохранение'), l('Sübuta əsaslanan ümumi məlumat', 'Evidence-based general information', 'Доказательная общая информация'), 'medical research evidence', 'healthcare'),
  spec('fitness', 'life', 'dumbbell', l('İdman və qidalanma', 'Fitness and nutrition', 'Спорт и питание'), l('Məşq planı, bərpa, qida', 'Training, recovery, food', 'Тренировки, восстановление, питание'), 'fitness workout plan', 'nutrition'),
  spec('education', 'life', 'graduation-cap', l('Təhsil', 'Education', 'Образование'), l('Kurs quruluşu, izah, qiymətləndirmə', 'Course design, teaching, assessment', 'Курсы, объяснение, оценивание'), 'curriculum design teaching', 'learning tutor'),
  spec('research', 'life', 'flask-conical', l('Elmi tədqiqat', 'Scientific research', 'Научные исследования'), l('Mənbə, metod, sübut', 'Sources, methods, evidence', 'Источники, методы, доказательства'), 'deep research', 'scientific literature review'),
  spec('architecture', 'life', 'building-2', l('Memarlıq və interyer', 'Architecture and interiors', 'Архитектура и интерьер'), l('Məkan, material, işıq', 'Space, materials, light', 'Пространство, материалы, свет'), 'interior design architecture', 'space planning'),
];

export const NAMES = [
  'Aysel', 'Rəşad', 'Nigar', 'Elvin', 'Ləman', 'Tural', 'Günel', 'Kamran', 'Səbinə', 'Orxan', 'Fidan', 'Cavid', 'Nərmin', 'Emin', 'Zəhra', 'Ruslan',
  'Aytən', 'Murad', 'Lalə', 'Samir', 'Ülviyyə', 'Fərid', 'Sevda', 'Anar', 'Mədinə', 'İlkin', 'Arzu', 'Toğrul', 'Xəyalə', 'Rauf', 'Dilarə', 'Vüsal',
];

/** "custom" has no prompt: the boss writes the character in `temperText` of the agent. */
export const TEMPERS = [
  { id: 'pragmatic', label: l('Praqmatik', 'Pragmatic', 'Прагматик'), hint: l('Bu həftə nə etmək olar və neçəyə başa gələr', 'What can be done this week and what it costs', 'Что можно сделать на этой неделе и сколько это стоит'), prompt: 'pragmatic: you care about what can be done this week and what it costs' },
  { id: 'skeptic', label: l('Şübhəçi', 'Skeptical', 'Скептик'), hint: l('Zəif fərziyyələri və gizli riskləri açıq deyir', 'Names weak assumptions and hidden risks plainly', 'Прямо называет слабые допущения и скрытые риски'), prompt: 'skeptical: you look for weak assumptions and hidden risks and say so plainly' },
  { id: 'visionary', label: l('Uzaqgörən', 'Far-sighted', 'Дальновидный'), hint: l('Daha cəsarətli variantı və uzun nəticəni müdafiə edir', 'Pushes for the bolder version and the long-term result', 'Отстаивает смелый вариант и долгосрочный результат'), prompt: 'far-sighted: you push for the bolder version and the long-term consequence' },
  { id: 'empirical', label: l('Dəqiq', 'Precise', 'Точный'), hint: l('Razılaşmadan əvvəl rəqəm, mənbə və nümunə istəyir', 'Asks for numbers, sources and examples before agreeing', 'Прежде чем согласиться, просит цифры, источники и примеры'), prompt: 'evidence-driven: you ask for numbers, sources and examples before agreeing' },
  { id: 'contrarian', label: l('Müxalif', 'Contrarian', 'Оппонент'), hint: l('Hamı razılaşanda əks mövqeyi vicdanla yoxlayır', 'Tests the opposite view in good faith when everyone agrees', 'Когда все согласны, честно проверяет противоположную позицию'), prompt: 'contrarian: when everyone agrees you test the opposite position, in good faith' },
  { id: 'connector', label: l('Birləşdirici', 'Connector', 'Объединяющий'), hint: l('Deyilənlərin üstündə qurur, fikir ayrılığını qərara çevirir', 'Builds on what was said and turns disagreement into a decision', 'Развивает сказанное и превращает спор в решение'), prompt: 'a connector: you build on what others said and turn disagreement into a decision' },
  { id: 'custom', label: l('Başqa', 'Other', 'Другой'), hint: l('Xarakteri özünüz yazırsınız', 'You describe the character yourself', 'Вы описываете характер сами') },
];
export const TEMPER_LENGTH = 2000;
/** What a member is like, for prompts. Empty when the boss chose "custom" and wrote nothing. */
export const characterOf = (agent) => (agent.temper === 'custom' ? String(agent.temperText ?? '').trim() : TEMPERS.find((t) => t.id === agent.temper)?.prompt ?? '');

export const PROVIDERS = [
  { id: 'claude', label: 'Claude', icon: 'sparkles' },
  { id: 'codex', label: 'Codex', icon: 'code' },
];
export const EFFORTS = { minimal: l('Minimal', 'Minimal', 'Минимум'), low: l('Aşağı', 'Low', 'Низкий'), medium: l('Orta', 'Medium', 'Средний'), high: l('Yüksək', 'High', 'Высокий'), xhigh: l('Çox yüksək', 'Very high', 'Очень высокий'), max: l('Maksimum', 'Maximum', 'Максимум') };

/** The same effort, or the nearest lower one the model knows. Some models have no effort, and then the choice waits for the next one. */
export function fitEffort(wanted = 'low', efforts = []) {
  const order = Object.keys(EFFORTS);
  if (!efforts.length || efforts.includes(wanted)) return wanted;
  return efforts.findLast((e) => order.indexOf(e) < order.indexOf(wanted)) ?? efforts[0];
}

/** `rounds` is how many times the floor goes around after one message from the boss. */
export const DEPTHS = [
  { id: 'short', label: l('Qısa', 'Short', 'Коротко'), hint: l('Hərə bir dəfə', 'Once each', 'По одному разу'), icon: 'message-circle', rounds: 1 },
  { id: 'normal', label: l('Normal', 'Normal', 'Обычно'), hint: l('Fikir və cavab', 'Views and replies', 'Мнения и ответы'), icon: 'messages-square', rounds: 2 },
  { id: 'deep', label: l('Dərin', 'Deep', 'Глубоко'), hint: l('Uzun mübahisə', 'Long debate', 'Долгий спор'), icon: 'flame', rounds: 4 },
];

/** Whether members speak one after another or answer at the same time. Topics without the field use the first one. */
export const TURNS = [
  { id: 'sequence', icon: 'list-ordered', label: l('Növbə ilə', 'One by one', 'По очереди'), hint: l('Hər kəs əvvəlkini görüb danışır', 'Each one hears the previous', 'Каждый слышит предыдущего') },
  { id: 'parallel', icon: 'split', label: l('Paralel', 'In parallel', 'Параллельно'), hint: l('Hamı eyni anda cavab verir', 'Everyone answers at once', 'Все отвечают сразу') },
];

/** Who answers a message meant for everybody. "smart" lets a cheap model choose. Topics without the field use it. */
export const SPEAKERS = [
  { id: 'smart', icon: 'target', label: l('Uyğun olanlar', 'Those it concerns', 'Те, кого касается'), hint: l('Ucuz model 1-2 üzv seçir, qənaətlidir', 'A cheap model picks one or two, saves tokens', 'Дешёвая модель выбирает 1-2, экономно') },
  { id: 'all', icon: 'users', label: l('Hamı', 'Everybody', 'Все'), hint: l('Hər mesajı bütün üzvlər oxuyur', 'Every member reads every message', 'Каждое сообщение читают все') },
];

/** How many of the latest messages a member reads word for word. Older ones reach it as short minutes, and with "all"
 * nothing is summarised. "custom" stands for a number the boss types. Topics without the field use 30. */
export const WINDOWS = [
  { id: 10, icon: 'coins', label: l('10 mesaj', '10 messages', '10 сообщений'), hint: l('Ən qənaətli', 'Cheapest', 'Дешевле всего') },
  { id: 30, icon: 'scale', label: l('30 mesaj', '30 messages', '30 сообщений'), hint: l('Tövsiyə olunur', 'Recommended', 'Рекомендуется') },
  { id: 50, icon: 'layers', label: l('50 mesaj', '50 messages', '50 сообщений'), hint: l('Daha çox kontekst', 'More context', 'Больше контекста') },
  { id: 80, icon: 'library', label: l('80 mesaj', '80 messages', '80 сообщений'), hint: l('Uzun söhbətlər', 'Long talks', 'Длинные беседы') },
  { id: 'all', icon: 'messages-square', label: l('Hamısı', 'All', 'Все'), hint: l('Xülasəsiz, ən bahalı', 'No minutes, costliest', 'Без сводки, дороже всего') },
  { id: 'custom', icon: 'pen-line', label: l('Öz sayım', 'My number', 'Своё число'), hint: l('İstədiyiniz qədər', 'As many as you want', 'Сколько нужно') },
];
export const DEFAULT_WINDOW = 30;
export const WINDOW_MAX = 500;
/** "all", a whole number of messages from 1 to WINDOW_MAX, or null for anything else. */
export const fitWindow = (value) => (value === 'all' ? 'all' : Number.isInteger(value) && value >= 1 && value <= WINDOW_MAX ? value : null);
/** The number of latest messages read in full; Infinity for "all". */
export const windowOf = (topic) => {
  const value = fitWindow(topic?.recent) ?? DEFAULT_WINDOW;
  return value === 'all' ? Infinity : value;
};

/** Tokens in a short form: 950, 12k, 1.4M. */
export const shortTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n ?? 0));

/** What members may do in the folder that is connected to a topic. */
export const FOLDER_ACCESS = [
  { id: 'read', icon: 'book-open', label: l('Oxumaq', 'Read', 'Чтение'), hint: l('Yalnız baxsınlar', 'Only look', 'Только смотреть') },
  { id: 'write', icon: 'pen-line', label: l('Yazmaq', 'Write', 'Изменение'), hint: l('Faylları dəyişsinlər', 'Change files', 'Менять файлы') },
  { id: 'full', icon: 'square-terminal', label: l('Tam iş', 'Full work', 'Полная работа'), hint: l('Fayllar və terminal', 'Files and terminal', 'Файлы и терминал') },
];

export const REACTIONS = [
  { id: 'agree', icon: 'thumbs-up', label: l('Razıyam', 'I agree', 'За') },
  { id: 'disagree', icon: 'thumbs-down', label: l('Razı deyiləm', 'I disagree', 'Против') },
  { id: 'idea', icon: 'lightbulb', label: l('Yaxşı fikir', 'Good idea', 'Хорошая идея') },
  { id: 'question', icon: 'circle-question-mark', label: l('Sualım var', 'I have a question', 'Есть вопрос') },
  { id: 'fire', icon: 'flame', label: l('Əla', 'Excellent', 'Отлично') },
];

export const MAX_AGENTS = 8;
export const MAX_SKILLS = 6;
/** Ink, steel, paper, amber, lemon, and a light steel for the shadows of faces. Portraits are drawn in these colours. */
export const PALETTE = ['#080708', '#b2b6bd', '#f7f4f3', '#fdc600', '#ffe831', '#d4d5d8'];

/** Icons that can stand for a profession. Every one of them is in public/icons.svg. */
export const SPECIALTY_ICONS = `anchor atom baby banknote bike bird bone book-open bot box brain brain-circuit briefcase bug building-2 calendar-check camera car cat chart-column chart-line
chef-hat church clapperboard cloud code-xml coffee coins compass cookie cpu database dna dog drill droplets dumbbell ear egg eye factory feather film fish flame flask-conical flower fuel gamepad-2 gauge gavel gem
ghost gift glasses globe graduation-cap hammer handshake hard-hat headphones heart-pulse hotel house image key lamp landmark languages layout-dashboard leaf library lightbulb lock map martini megaphone
messages-square mic microscope moon-star mountain music newspaper paintbrush palette paw-print pen-tool piano pill pizza plane plug puzzle radio recycle rocket ruler sailboat salad satellite scale school scissors
scroll-text server shield-check ship shirt shopping-cart shovel smartphone sofa sparkles sprout stethoscope sun swords syringe target telescope tent terminal test-tube theater ticket timer tractor train-front trees
trending-up trophy truck umbrella users utensils volleyball wallet warehouse watch waves wheat wind wine wrench zap`.split(/\s+/);
