# Council

[English](README.md) | Azərbaycanca

![Council çatı](docs/chat.png)

İxtisaslaşmış subagentlərlə qrup çatı. Masanın başında siz oturursunuz, qalan üzvlər yaratdığınız subagentlərdir.

Müəllif: Vugar Safarzada

## İşə salmaq

Lazım olanlar:
- [Node.js](https://nodejs.org) 22 və ya yeni
- Ən azı biri, hesabınıza daxil olmuş vəziyyətdə: [Claude Code](https://code.claude.com/docs) və ya [Codex](https://developers.openai.com/codex). Agentlər sizin abunəliyinizlə işləyir, hər cavab onun limitindən gedir.

```bash
# Bunlardan birini və ya hər ikisini quraşdırın, sonra bir dəfə işə salıb hesabınıza daxil olun
npm install -g @anthropic-ai/claude-code
claude

npm install -g @openai/codex
codex

# Council
git clone https://github.com/vugarsafarzada/council.git
cd council
npm start
```

Sonra http://localhost:4950 ünvanını açın. `npm install` lazım deyil, kənar paket yoxdur. İlk açılışda adınızı soruşur, agentlər sizə belə müraciət edəcək. Adı sonra sidebar-ın altından dəyişmək olur.

Server terminal açıq olduqca işləyir, Ctrl+C ilə dayanır. Yeniləmək üçün: `git pull`, sonra yenidən `npm start`.

İstəyə bağlı:
- Google Chrome, Edge, Brave və ya Chromium: agentlərin PDF hazırlaması üçün. Yoxdursa, sənəd `.md` kimi gəlir.
- ffmpeg: agentlər videonu 9 kadr kimi görür.
- poppler: Codex agentləri PDF oxuyur.

macOS-da sınanıb. Linux-da da işləməlidir, Windows yoxlanmayıb.

## Subagentlər

Subagent topicdən ayrı yaşayır və bir neçə topicə qoşula bilər. Adına, şəklinə və ya masadakı yerinə klik edəndə səhifəsi açılır:
- **Model:** Claude və ya Codex, model, effort. İstənilən vaxt dəyişir, növbəti mesajdan işləyir. Versiya da seçilir: "Ən yeni" yeni versiyaya özü keçir, konkret versiya (məsələn, Opus 4.8 və ya GPT-6 Sol) isə dəyişmir. Siyahını quraşdırdığınız Claude Code və Codex verir.
- **Portret:** yaradılanda agentin öz modeli SVG çəkir. Öz şəklinizi yükləyə və ya yenidən çəkdirə bilərsiniz.
- **Xüsusi təlimat:** yalnız bu agent görür, bütün topiclərdə işləyir.
- **Skilllər:** əvvəl `skills/` qovluğu, sonra [skills.sh](https://skills.sh) kataloqu yoxlanır, uyğunu yoxdursa agent özü yazır. Səhifədən seçmək və çıxarmaq olur.
- **Yeni ixtisas:** ixtisas siyahısının başındakı "Yeni ixtisas yarat" ilə ad və təsvir verirsiniz. AI ikon seçir, qısa izahı üç dildə yazır, skill tapır və ya yazır. İxtisas `data/specialties.json` faylında qalır və hər yerdə seçilir. Təsvirinizi bu ixtisasda olan agent də görür. Qələm düyməsi ilə redaktə olunur: ad, təsvir, ikon, qısa izah və skilllər əl ilə, ya da AI yeni təsvirə görə. Dəyişiklik həmin ixtisasdakı agentlərə də keçir, skillləri isə yalnız siz onları ayrıca dəyişməmisinizsə. Silinən ixtisasın agentləri və skillləri qalır.
- **Linkdən skill:** "Skillləri seç" pəncərəsində linki yapışdırın. GitHub (qovluq, `SKILL.md` və ya bütöv repo), skills.sh, birbaşa `.md` faylı və `npx skills add ...` sətri tanınır. Repoda bir neçə skill varsa, hansıları istədiyinizi soruşur. Yüklənən skill bütün agentlər üçün siyahıda qalır, yeni agent və yeni topic yaradanda da seçilir. Eyni linki yenidən yapışdırmaq skilli yeniləyir. Gizli repolar dəstəklənmir.
- **MCP:** HTTP ünvanı və ya yerli əmr. "Saxla və yoxla" bağlantını sınayır və alətləri göstərir.
- **Çatlar:** hansı topiclərdə olduğu və tarixçəni görüb-görmədiyi.

## Topiclər və izolyasiya

- Hər topic ayrı otaqdır. Eyni agent iki topicdə olsa belə, birində danışılanı digərində bilmir.
- `#Topic adı` yazanda həmin topicin o ana qədərki söhbəti və faylları bu masaya açılır. Sonradan orada yazılanlar üçün yenidən `#` lazımdır. Bunu yalnız siz edə bilərsiniz.
- Topicə üzv əlavə edəndə **Bütün çat tarixçəsini paylaş** seçimi çıxır. Söndürülübsə, üzv yalnız qoşulduqdan sonrakı mesajları və faylları görür. Sonradan açmaq olur, geri bağlamaq olmur.
- İzolyasiya fayl səviyyəsindədir: hər üzv üçün `data/topics/<topic>/views/<agent>/` qovluğunda yalnız ona icazəli olanlar yığılır və agent oradan kənarı oxuya bilmir.

- **Topici sıfırla** (sağdakı panelin altında) bütün mesajları və faylları silir. Üzvlər, ad və ayarlar qalır. Başqa topiclərdə `#` ilə açılmış surətlər də silinir. Geri qaytarmaq olmur.

## Danışıq qaydası

- **Açıq mesaj:** hər üzv növbə ilə baxır və yazır, reaksiya verir, ya da susur.
- **@Ad:** mesajı hamı görür, sözü yalnız həmin üzv alır. Üzvün mesajına cavab vermək də eyni işi görür.
- **@all:** bütün subagentlər cavab verir. Agent də müzakirədə bir dəfə `@all` işlədə bilər.
- **Danışıq qaydası:** topic panelində və yeni topic ekranında seçilir, söhbətin ortasında da dəyişir.
  - **Növbə ilə:** hər kəs əvvəlkinin dediyini görüb danışır. Fikirlər bir-birinə bağlı olur, amma gözləmək uzun çəkir.
  - **Paralel:** hamı eyni anda cavab verir, cavablar hazır olduqca gəlir. Üzvlər bir-birini növbəti dövrədə görür, ona görə "Qısa" dərinlikdə bir-birinə cavab vermirlər (kimsə kimisə @ ilə çağırmasa).
- **Siz yazanda:** danışan üzv (paraleldə hamısı) sözünü bitirir, qalan növbə ləğv olunur. "Dayandır" dərhal kəsir.
- **Dərinlik:** Qısa 1, Normal 2, Dərin 4 dövrə. Dövrə və effort artdıqca limit tez xərclənir.
- **Dil:** agentlər söhbətə interfeysin dilində başlayır. Siz başqa dildə yazsanız, hamısı o dilə keçir.

## Layihə üzərində iş

Yeni topic ekranında və ya sağdakı paneldə **Qovluq qoş** düyməsini basın, layihənin qovluğunu və icazəni seçin:

| İcazə | Nə verir |
| --- | --- |
| Oxumaq | Fayllara baxmaq və axtarmaq |
| Yazmaq | Üstəlik fayl yaratmaq, dəyişmək, silmək |
| Tam iş | Üstəlik əmr işlətmək: test, build, git, skript |

- **Əmrlər macOS-da sandbox içində işləyir.** Yalnız həmin qovluğa yazır, internetə çıxmır, Council-in özünə, açarlarınıza, sənədlərinizə və brauzer məlumatlarına çata bilmir. Diskin qalan yerlərini oxuya və kompüterinizdəki proqramlara (məsələn, yerli data bazasına) qoşula bilir.
- **Daha çoxu lazım olan əmr** (`npm install`, `git push`) üçün çatda əmri və səbəbi göstərən kart çıxır: bir dəfə icazə, bu topicdə həmişə icazə, ya da rədd. İcazə verilən əmr sizin hüquqlarınızla işləyir. Linux və Windows-da sandbox yoxdur, ona görə hər əmr soruşulur.
- **Hər dəyişiklik** mesajın altında görünür: fayla basanda fərq açılır, "Geri al" faylı əvvəlki halına qaytarır (fayl ondan sonra yenidən dəyişməyibsə). Çox böyük layihələrdə (6000-dən çox fayl) və böyük fayllarda əmrlərin etdiyi dəyişikliklər siyahıya düşmür, ona görə git də işlədin.
- `.env`, şəxsi açar və buna bənzər fayllar fayl alətlərinə bağlıdır. Layihənin içindəkiləri əmrlər oxuya bilir, çünki proqramınız onlarsız işləmir.
- Qovluq topicə aiddir: həmin topicin bütün üzvləri eyni qovluqda işləyir, başqa topiclər onu görmür.

### Layihə bilikləri

Qovluqdakı `.council/learned` üzvlərin layihə haqqında öyrəndiklərini saxlayır: kodun burada necə yazıldığını, harada nəyin olduğunu və niyə olduğunu, komandanın necə işlədiyini. Layihə qoşulanda Council bu qovluğu özü yaradır.

- Birbaşa `learned/` içindəki fayllar (məsələn `GENERAL_RULES.md`) hamı üçündür. Hər ixtisasın öz qovluğu var, məsələn `frontend/` və ya `backend/`, indeksi isə `README.md`-dir.
- Üzv yalnız hamı üçün olan faylları və öz ixtisasının qovluğunu oxuyur, qalanını yalnız tapşırıq ora toxunanda açır. İşə başlamazdan əvvəl oxuyur, ona görə hərəkət edir, sualı olanda ilk ora baxır.
- Üzvün öz ixtisasında layihə haqqında öyrəndikləri onun qovluğuna yazılır, ingiliscə, hər AI agentin anlayacağı şəkildə.
- Öz qovluğu olmayan üzv ilk real işdən əvvəl sizdən bir dəfə soruşur: əvvəlcə layihəni öyrənsinmi? "Hə" desəniz, indiyə qədər işin necə görüldüyünü öyrənir, qovluğunu yazır və yoxlama üçün komanda rəhbərinə (yoxdursa sizə) xəbər verir. "Yox" desəniz, onsuz davam edir.
- Jurnaldan və müvəqqəti fayllardan fərqli olaraq `learned/` git-dən gizlədilmir, bilikləri repo ilə paylaşmaq olar.

### Gedişat jurnalı

Topicdə baş verən hər şey qovluqdakı `.council/logs`-a yazılır: bütün mesajlar tam, hər üzvün nəyi oxuduğu, dəyişdiyi, yaratdığı və sildiyi, hər əmr çıxış kodu və nəticəsinin sonu ilə, verdiyiniz və ya vermədiyiniz icazələr, fasilitatorun seçdiyi addımlar və dəyişdiyiniz ayarlar. Hər sətir tarix, saat, topic və kimin etdiyi ilə başlayır. Hər topicin orada öz qovluğu var (hansının kimə aid olduğunu `INDEX.md` deyir), deyilənlər görülən işdən ayrı saxlanır, hər gün ayrı faylda:

- `<topic>/conversation/YYYY-MM-DD.log`: mesajlar, qərarlar, suallar və cavablar, hər mesajın dəyişdiyi fayllar. Üzvlər sual verməzdən əvvəl burada axtarır.
- `<topic>/activity/YYYY-MM-DD.log`: üzvlərin nəyi oxuduğu və işlətdiyi, əmrlər nəticələri ilə, icazə istəkləri.

Köhnə versiyadan qalan tək `PROGRESS_LOG.log` ilk yazılışda bu quruluşa bölünür, özü isə `.council/backup`-da saxlanır.

- Qovluğu olmayan topiclər eyni jurnalı Council-in işə salındığı qovluğa yazır (`COUNCIL_HOME` ilə dəyişmək olar).
- Jurnal yalnız böyüyür. Topici silmək və ya sıfırlamaq ona toxunmur, üzvlər onu nə alətlə, nə də əmrlə dəyişə və silə bilmir.
- Üzvlər öz müvəqqəti fayl və qovluqlarını da layihəyə səpələmək əvəzinə `.council` içində, jurnalın yanında saxlayır.
- `.council/.gitignore` jurnalı və müvəqqəti faylları git-dən kənarda saxlayır, çünki orada bütün söhbətlər var. Onları da commit etmək istəsəniz, həmin faylı silin.

## Goal

Goal olmayanda müzakirə seçdiyiniz dövrələrdən sonra dayanır. Goal olanda özü davam edir. `/goal` yazıb nəyə çatmaq istədiyinizi əlavə edin, ya da hədəf düyməsini basın. Nəyin hazır sayılacağını da yazın, sonu bu müəyyən edir.

- **Aparıcı:** söhbət hər dəfə dayananda çatda görünməyən aparıcı onu oxuyur və növbəti addımı kimin atacağına qərar verir. Üzvlərdən birinin modelini aşağı effort ilə işlədir.
- **Sizə sual:** cavabı yalnız siz bilirsinizsə, üzvlərdən biri soruşur və iş gözləyir. Cavabınız onu yenidən başladır. "Cavabsız davam etsinlər" də seçmək olur.
- **Son:** goala çatıldığını çatda sübut göstərməlidir: hazır fayl, qərar, uğurla bitən əmr. Plan və vəd sayılmır.
- **İdarə:** çatın üstündəki zolaq cari addımı göstərir. Oradan, ya da `/goal dayandır`, `/goal davam`, `/goal sil` ilə idarə olunur. "Dayandır" düyməsi goalı da dayandırır.
- **Özü dayanır:** sizdən söz olmadan 40 addım atılanda, heç kim yeni söz deməyəndə, xəta olanda və server yenidən başlayanda.

Goal Claude və ya Codex limitinizi çox xərcləyə bilər: hər addım ən azı iki model çağırışıdır.

## Sərfə qənaət

Hər agent hər cavabda təlimatını və söhbəti yenidən oxuyur, ona görə token sərfi sürətlə böyüyür. Council bunu belə azaldır:

- **Kim cavab verir:** hamıya yazılan mesajda hamı oyanmır. Ucuz model (Haiku və ya otaqdakı ən ucuz Codex modeli) mesaja uyğun 1-2 üzvü seçir. Paneldə "Hamı" seçsəniz, əvvəlki kimi hamı oxuyur. `@Ad` və `@all` heç vaxt seçiciyə getmir.
- **Söhbət:** son 30 mesaj oxunur, ondan əvvəlkilərin xülasəsi verilir. Xülasəni ucuz model yazır və hər 15 yeni mesajdan bir yeniləyir. Köhnə uzun mesajlar, dəyişən faylların və əmrlərin uzun siyahıları qısaldılır. Tam tarixçə faylda qalır, agent lazım olanda oxuyur.
- **Skilllər:** uzun skillin təlimatda yalnız təsviri olur, agent onu sual onunla bağlı olanda açır.
- **Sərf görünür:** paneldə "Sərf" bölməsi topicin neçə token işlətdiyini üzvlərə görə göstərir. Agent səhifəsində bütün topiclər üzrə cəm, hər cavabın altında isə həmin cavabın sərfi var.

Ölçü: AgroOne-da (5 üzv) bir sual əvvəl təxminən 650 min token oxunurdu, indi təxminən 120 min, onun da yarıdan çoxu daha ucuz keşdən gəlir. Uzun topicdə ilk xülasə bir dəfəlik daha çox oxuyur.

## Öyrənmə

Agentlər sizdən öyrənir. İrad bildirəndə, nəyi bəyəndiyinizi deyəndə və ya istək bildirəndə agent bunu öz `LEARNING_LOGS.md` faylına tarix və saatla dərs kimi yazır və bundan sonra bütün topiclərdə tətbiq edir.

- **Ümumi dərslər:** "bu hamınız üçündür" dediyiniz dərslər `GENERAL_LEARNING_LOGS.md` faylına düşür və bütün agentlər onlara əməl edir.
- **Öz səhvləri:** agentin özünün gördüyü səhv sizdən soruşulmadan yazılmır. Çatda kart çıxır, siz mətni düzəldib saxlayır ya da imtina edirsiniz.
- **İdarə:** agent səhifəsində "Öyrəndikləri", Subagentlər səhifəsində "Ümumi dərslər" bölməsi var. Oradan dərsləri oxumaq, əl ilə əlavə etmək və silmək olur.
- **Geri sarma:** geri sarılan mesajdan öyrənilən dərs də silinir.
- **Diqqət:** dərslər ümumi qaydalar şəklində yazılır, amma yenə də bir topicdə dediyiniz söz başqa topiclərə daşınır.

## Geri sarma

Öz mesajınızın üstündə "Bu mesaja geri qayıt" düyməsi var. Basanda həmin mesaj və ondan sonrakı bütün söhbət silinir, sanki heç yazılmayıb. Mətniniz faylları ilə yazı qutusuna qayıdır, dəyişib yenidən göndərə bilərsiniz. Danışan agent dayandırılır. Agentlər bu müddətdə layihə fayllarını dəyişibsə, onları da geri almaq olar. Sonradan başqa cür dəyişmiş fayla toxunulmur. Silinən hissədə qoyulmuş goal da silinir.

## Fayl göndərmək

Şəkli, PDF-i və ya medianı sürükləyib buraxın, düymə ilə seçin, ya da açıq çatın istənilən yerində yapışdırın (Cmd+V). Sonra mətni yazmağa davam edin, hamısı bir mesaj kimi gedir. Yükləmə bitməmiş Enter bassanız, mesaj yükləmə bitən kimi göndərilir.

Agentlər də fayl göndərir: PDF sənəd, özlərinin SVG ilə çəkdiyi sxem, internetdən şəkil, audio və ya video, mətn faylı. Kompüterdə saxladıqları şəkli, PDF-i, audionu və ya videonu da göndərə bilirlər, məsələn çəkdikləri screenshot-u. Bunu layihə qovluğunda `.council/tmp/` içinə, qovluq qoşulmayıbsa sistemin müvəqqəti qovluğuna saxlayırlar. Council-un öz məlumat qovluğundan və bu yerlərdən kənardan fayl götürülmür.

## Təhlükəsizlik

- Server yalnız bu kompüterdən açılır.
- Agent yalnız öz görünüş qovluğunu və skilllərini oxuyur, vebdə axtarış edir. Siz topicə qovluq qoşmayınca kompüterinizdəki fayllar və terminal ona bağlıdır.
- Qoşulmuş qovluqda oxunanlar söhbətin qalanı kimi Anthropic və ya OpenAI-a gedir. Dəyişən kodu özünüz işə salmazdan əvvəl ona baxın.
- Kataloqdan yalnız mətn faylları saxlanır, skriptlər yüklənmir.
- MCP açarları `data/agents/` qovluğunda, yalnız sizin istifadəçinizin oxuya bildiyi faylda, şifrələnmədən saxlanır və brauzerə qaytarılmır.
- MCP serverləri sizin hüquqlarınızla işləyir və agent onların alətlərini soruşmadan çağırır. Məsələn, fayl sisteminə çıxışı olan MCP topic izolyasiyasını da keçə bilər. Yalnız tanıdığınız serverləri qoşun.
- Codex agentləri `~/.codex/AGENTS.md` faylınızı da görür, Codex bunu söndürməyə imkan vermir.

## Qovluqlar

| Yol | Məzmun |
| --- | --- |
| `public/` | HTML, CSS, JS interfeysi. Tərcümələr `public/js/strings.js` faylındadır |
| `server.js`, `lib/` | Server, növbə məntiqi, Claude və Codex mühərrikləri, skill, MCP və fayl işi |
| `skills/` | Agentlərin skillləri və `registry.json` |
| `data/` | Subagentlər, topiclər, mesajlar, fayllar |
| `test/` | `npm test` |

Ayarlar (mühit dəyişənləri): `PORT`, `COUNCIL_USER` (ad soruşulmasın deyə əvvəlcədən adınız), `COUNCIL_DATA`, `COUNCIL_SKILLS`, `COUNCIL_HOME`, `COUNCIL_CHROME`.

## Lisenziya

[MIT](LICENSE), © 2026 Vugar Safarzada. Kodu sərbəst istifadə etmək, dəyişmək və yaymaq olar, müəllif qeydi saxlanmalıdır. İkonlar və şrift öz lisenziyası ilədir: Lucide (ISC), Commissioner (OFL).
