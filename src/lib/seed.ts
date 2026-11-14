import type { DB } from './store';
import type { Assignment, Pos, Student, Teacher, Unit, Word, WordStat } from './types';
import { applyResultToStats } from './progress';
import { localDate, makeCloze } from './utils';

// Row format: word | pos | ipa | meaning | example | distractor1, distractor2, distractor3
interface UnitSeed {
  key: string;
  grade: number;
  number: number;
  title: string;
  topic: string;
  description: string;
  rows: string;
  grammar: string;
}

const UNITS: UnitSeed[] = [
  {
    key: '7-1',
    grade: 7,
    number: 1,
    title: 'Hobbies',
    topic: 'Sở thích',
    description: 'Nói về sở thích và các hoạt động lúc rảnh rỗi.',
    rows: `
hobby|n|/ˈhɒbi/|sở thích|My favourite hobby is collecting stamps.|habit, garden, insect
collect|v|/kəˈlekt/|sưu tầm, thu thập|My brother likes to collect old coins.|arrange, share, protect
gardening|n|/ˈɡɑːdnɪŋ/|làm vườn|My grandma spends her mornings gardening.|jogging, painting, cooking
horse riding|n|/ˈhɔːs ˌraɪdɪŋ/|cưỡi ngựa|Horse riding is an unusual hobby in my town.|mountain climbing, ice skating, gardening
unusual|adj|/ʌnˈjuːʒuəl/|khác thường, lạ|Building dollhouses is an unusual hobby.|patient, valuable, creative
insect|n|/ˈɪnsekt/|côn trùng|Lan likes watching small insects in the garden.|plant, flower, stamp
patient|adj|/ˈpeɪʃnt/|kiên nhẫn|You need to be patient to grow vegetables.|unusual, creative, careful
creative|adj|/kriˈeɪtɪv/|sáng tạo|Making models helps children become more creative.|patient, valuable, boring
arrange|v|/əˈreɪndʒ/|sắp xếp|She likes to arrange flowers in a vase.|collect, share, carve
share|v|/ʃeə(r)/|chia sẻ|I often share my photos with my friends.|arrange, collect, borrow
valuable|adj|/ˈvæljuəbl/|có giá trị, quý giá|This old stamp is very valuable.|unusual, patient, cheap
jogging|n|/ˈdʒɒɡɪŋ/|chạy bộ|My dad goes jogging every morning.|gardening, swimming, skating`,
    grammar: `# Unit 1 – Hobbies: Thì hiện tại đơn & tương lai đơn

## 1. Thì hiện tại đơn (Present Simple)
Dùng để nói về **thói quen**, **sở thích** và **sự thật hiển nhiên**.

| Thể | Cấu trúc | Ví dụ |
|---|---|---|
| Khẳng định | S + V(s/es) | She **collects** stamps. |
| Phủ định | S + don't/doesn't + V | He **doesn't like** jogging. |
| Nghi vấn | Do/Does + S + V? | **Do** you **like** gardening? |

> 💡 Mẹo: Thêm **-es** với động từ tận cùng là *-o, -s, -sh, -ch, -x, -z*: go → goes, watch → watches.

## 2. Thì tương lai đơn (Future Simple)
Dùng để nói về **dự định quyết định ngay lúc nói** hoặc **dự đoán**.

- S + **will** + V: *I think I **will take up** horse riding next year.*
- S + **won't** + V: *She **won't** give up her hobby.*

## 3. Động từ chỉ sở thích
**like / love / enjoy / hate + V-ing**
- I **enjoy collecting** coins.
- My sister **loves arranging** flowers.`,
  },
  {
    key: '7-2',
    grade: 7,
    number: 2,
    title: 'Healthy Living',
    topic: 'Sức khỏe',
    description: 'Thói quen sống lành mạnh và chăm sóc cơ thể.',
    rows: `
healthy|adj|/ˈhelθi/|khỏe mạnh, lành mạnh|Eating vegetables keeps you healthy.|sticky, dry, tired
diet|n|/ˈdaɪət/|chế độ ăn uống|A balanced diet is good for your body.|habit, calorie, skin
habit|n|/ˈhæbɪt/|thói quen|Reading before bed is a good habit.|diet, hobby, rule
skin|n|/skɪn/|làn da|Drink lots of water to keep your skin soft.|hair, lip, nail
acne|n|/ˈækni/|mụn trứng cá|Many teenagers have acne on their faces.|sunburn, flu, cough
sunburn|n|/ˈsʌnbɜːn/|sự cháy nắng|Wear a hat to avoid sunburn.|acne, fever, headache
exercise|v|/ˈeksəsaɪz/|tập thể dục|You should exercise for 30 minutes a day.|affect, relax, avoid
affect|v|/əˈfekt/|ảnh hưởng|Too much fast food can affect your health.|exercise, protect, cause
calorie|n|/ˈkæləri/|ca-lo (đơn vị năng lượng)|This cake has a lot of calories.|diet, vitamin, protein
vegetarian|n|/ˌvedʒəˈteəriən/|người ăn chay|My aunt is a vegetarian, so she doesn't eat meat.|volunteer, librarian, farmer
lip balm|n|/ˈlɪp bɑːm/|son dưỡng môi|Put on some lip balm when the weather is dry.|sun cream, face wash, hand soap
tired|adj|/ˈtaɪəd/|mệt mỏi|I feel tired if I stay up late.|healthy, active, fresh`,
    grammar: `# Unit 2 – Healthy Living: Câu đơn (Simple sentences)

## 1. Câu đơn là gì?
Câu đơn chỉ có **một mệnh đề độc lập** (một chủ ngữ + một động từ chính).

- *She **exercises** every day.*
- *My brother and I **go** jogging.* (chủ ngữ ghép)
- *He **washes** his face and **puts on** cream.* (vị ngữ ghép)

## 2. Lời khuyên với *should / shouldn't*
| Cấu trúc | Ví dụ |
|---|---|
| S + should + V | You **should** drink more water. |
| S + shouldn't + V | You **shouldn't** stay up late. |

> 🌿 Ghi nhớ: Sau **should** luôn là **động từ nguyên mẫu không "to"**.`,
  },
  {
    key: '8-1',
    grade: 8,
    number: 1,
    title: 'Leisure Time',
    topic: 'Thời gian rảnh',
    description: 'Các hoạt động giải trí và cân bằng cuộc sống.',
    rows: `
leisure|n|/ˈleʒə(r)/|thời gian rảnh rỗi|What do you usually do in your leisure time?|pleasure, balance, puzzle
hang out|phr|/hæŋ ˈaʊt/|đi chơi, tụ tập|I often hang out with my friends at weekends.|log on, give up, take up
bracelet|n|/ˈbreɪslət/|vòng đeo tay|She made a beautiful bracelet for her mum.|necklace, puzzle, button
detest|v|/dɪˈtest/|ghét cay ghét đắng|I detest waking up early on Sundays.|adore, fancy, knit
adore|v|/əˈdɔː(r)/|rất thích, mê|My little sister adores cats.|detest, ignore, refuse
fancy|v|/ˈfænsi/|thích, muốn|Do you fancy going to the cinema tonight?|detest, knit, message
knit|v|/nɪt/|đan (len)|My grandmother taught me how to knit a scarf.|sew, carve, paint
balance|n|/ˈbæləns/|sự cân bằng|You need a good balance between work and play.|leisure, pressure, habit
addicted|adj|/əˈdɪktɪd/|nghiện|Some teenagers are addicted to computer games.|relaxed, satisfied, bored
puzzle|n|/ˈpʌzl/|trò chơi đố, xếp hình|We spent the evening doing a jigsaw puzzle.|bracelet, riddle, poster
message|v|/ˈmesɪdʒ/|nhắn tin|I message my best friend every evening.|browse, knit, chat
DIY|n|/ˌdiː aɪ ˈwaɪ/|việc tự làm (đồ thủ công)|My dad loves DIY and fixes everything at home.|IT, PE, ICT`,
    grammar: `# Unit 1 – Leisure Time: Động từ chỉ sự yêu thích + V-ing / to V

## 1. Động từ chỉ sự yêu thích / ghét
| Chỉ đi với **V-ing** | Đi với **V-ing** hoặc **to V** |
|---|---|
| adore, fancy, detest, enjoy, don't mind | like, love, hate, prefer |

**Ví dụ:**
- I **adore reading** comics.
- She **detests doing** housework.
- They **like to play** / **like playing** badminton.

## 2. Lưu ý
> ⚠️ *Fancy* thường dùng trong câu hỏi đề nghị: **Do you fancy going** out?

## 3. Luyện tập nhanh
1. My brother detests ______ (get) up early. → **getting**
2. Do you fancy ______ (watch) a film? → **watching**`,
  },
  {
    key: '8-2',
    grade: 8,
    number: 2,
    title: 'Life in the Countryside',
    topic: 'Nông thôn',
    description: 'Cuộc sống, con người và công việc ở vùng quê.',
    rows: `
countryside|n|/ˈkʌntrisaɪd/|vùng nông thôn|My grandparents live in the countryside.|downtown, suburb, capital
harvest|v|/ˈhɑːvɪst/|thu hoạch|Farmers harvest rice in the autumn.|herd, load, plant
cattle|n|/ˈkætl/|gia súc (trâu, bò)|The children help their parents feed the cattle.|poultry, buffalo, insect
buffalo|n|/ˈbʌfələʊ/|con trâu|The boy is riding a buffalo across the field.|cattle, horse, goat
paddy field|n|/ˈpædi fiːld/|cánh đồng lúa|The paddy fields look golden in the harvest season.|flower garden, football pitch, parking lot
peaceful|adj|/ˈpiːsfl/|yên bình|Life in the village is quiet and peaceful.|vast, crowded, noisy
vast|adj|/vɑːst/|rộng lớn, bao la|We could see a vast area of green fields.|peaceful, narrow, tiny
hospitable|adj|/hɒˈspɪtəbl/|hiếu khách|The villagers are very hospitable to visitors.|picturesque, convenient, generous
picturesque|adj|/ˌpɪktʃəˈresk/|đẹp như tranh vẽ|We stayed in a picturesque village by the river.|hospitable, congested, modern
load|v|/ləʊd/|chất (hàng) lên|They load the rice onto the cart.|harvest, herd, unload
herd|v|/hɜːd/|chăn, lùa (gia súc)|The boys herd the cows back home in the evening.|load, harvest, feed
convenient|adj|/kənˈviːniənt/|thuận tiện|Living near the market is very convenient.|peaceful, vast, difficult`,
    grammar: `# Unit 2 – Life in the Countryside: So sánh hơn của trạng từ

## 1. Trạng từ ngắn (1 âm tiết)
**adv + -er + than**
- The farmers work **harder than** before.
- He runs **faster than** his brother.

## 2. Trạng từ dài (2 âm tiết trở lên)
**more + adv + than**
- People in the countryside live **more peacefully than** city dwellers.

## 3. Trạng từ bất quy tắc
| Trạng từ | So sánh hơn |
|---|---|
| well | better |
| badly | worse |
| far | farther / further |
| little | less |
| much | more |

> 🌾 *My grandpa wakes up **earlier than** everyone in my family.*`,
  },
  {
    key: '8-3',
    grade: 8,
    number: 3,
    title: 'Teenagers',
    topic: 'Tuổi teen',
    description: 'Áp lực, mạng xã hội và đời sống tuổi mới lớn.',
    rows: `
pressure|n|/ˈpreʃə(r)/|áp lực|Many students feel a lot of pressure before exams.|balance, forum, account
forum|n|/ˈfɔːrəm/|diễn đàn|I posted my question on an online forum.|account, website, club
bully|v|/ˈbʊli/|bắt nạt|It is wrong to bully younger students.|browse, concentrate, support
concentrate|v|/ˈkɒnsntreɪt/|tập trung|I can't concentrate when the TV is on.|bully, browse, relax
stressed|adj|/strest/|căng thẳng|She feels stressed because of her homework.|relaxed, addicted, excited
account|n|/əˈkaʊnt/|tài khoản|You need an account to join the forum.|forum, password, profile
browse|v|/braʊz/|lướt (web)|He browses the internet for new ideas.|bully, message, delete
log on|phr|/lɒɡ ˈɒn/|đăng nhập|Log on to the school website to check your marks.|hang out, give up, pass down
expectation|n|/ˌekspekˈteɪʃn/|sự kỳ vọng|Parents often have high expectations of their children.|pressure, decision, generation
club|n|/klʌb/|câu lạc bộ|She joined the school art club last month.|forum, team, account`,
    grammar: `# Unit 3 – Teenagers: Câu đơn và câu ghép

## 1. Câu ghép (Compound sentences)
Nối **hai mệnh đề độc lập** bằng liên từ **FANBOYS**: *for, and, nor, but, or, yet, so*.

- I was tired, **so** I went to bed early.
- She likes music, **but** she doesn't play any instruments.

## 2. Trạng từ liên kết
**; however, / ; therefore, / ; otherwise,**
- He studied hard**; therefore,** he passed the exam.

> 📌 Trước liên từ trong câu ghép thường có **dấu phẩy**.`,
  },
  {
    key: '9-1',
    grade: 9,
    number: 1,
    title: 'Local Community',
    topic: 'Cộng đồng địa phương',
    description: 'Nghề thủ công, cơ sở vật chất và con người ở địa phương.',
    rows: `
community|n|/kəˈmjuːnəti/|cộng đồng|Our community has a new library.|generation, facility, attraction
artisan|n|/ˌɑːtɪˈzæn/|thợ thủ công|The artisans in this village make beautiful pottery.|volunteer, vegetarian, tourist
craft|n|/krɑːft/|nghề thủ công|Weaving is a traditional craft in my hometown.|facility, pottery, attraction
pottery|n|/ˈpɒtəri/|đồ gốm|Bat Trang is famous for its pottery.|handicraft, jewellery, furniture
handicraft|n|/ˈhændikrɑːft/|đồ thủ công mỹ nghệ|Tourists love buying handicrafts as souvenirs.|pottery, facility, artisan
facility|n|/fəˈsɪləti/|cơ sở vật chất|The town has good sports facilities.|community, craft, resource
preserve|v|/prɪˈzɜːv/|bảo tồn, gìn giữ|We must preserve our traditional festivals.|carve, pass down, destroy
carve|v|/kɑːv/|chạm, khắc|He carves wood into small animals.|preserve, knit, weave
pass down|phr|/pɑːs ˈdaʊn/|truyền lại (đời sau)|Artisans pass down their skills to their children.|log on, hang out, set up
volunteer|n|/ˌvɒlənˈtɪə(r)/|tình nguyện viên|Volunteers cleaned the beach last Sunday.|artisan, vegetarian, visitor
generation|n|/ˌdʒenəˈreɪʃn/|thế hệ|The younger generation uses technology every day.|community, expectation, tradition
attraction|n|/əˈtrækʃn/|điểm thu hút (du lịch)|The old bridge is a popular tourist attraction.|facility, craft, community`,
    grammar: `# Unit 1 – Local Community: Cụm động từ (Phrasal verbs)

## 1. Cụm động từ là gì?
**Động từ + giới từ/trạng từ** tạo nghĩa mới.

| Cụm động từ | Nghĩa | Ví dụ |
|---|---|---|
| pass down | truyền lại | The craft is **passed down** through generations. |
| set up | thành lập | They **set up** a pottery workshop. |
| take over | tiếp quản | She **took over** her father's shop. |
| close down | đóng cửa | The old cinema **closed down** last year. |
| look after | chăm sóc | Volunteers **look after** the elderly. |

## 2. Câu hỏi với từ để hỏi + to V
- I don't know **where to buy** handicrafts.
- Can you tell me **how to get** to the museum?`,
  },
  {
    key: '9-2',
    grade: 9,
    number: 2,
    title: 'City Life',
    topic: 'Đô thị',
    description: 'Ưu và nhược điểm của cuộc sống thành phố.',
    rows: `
environment|n|/ɪnˈvaɪrənmənt/|môi trường|We should protect the environment by recycling.|infrastructure, pollution, generation
sustainable|adj|/səˈsteɪnəbl/|bền vững|Cities need sustainable ways to use energy.|reliable, liveable, congested
pollution|n|/pəˈluːʃn/|sự ô nhiễm|Air pollution is a big problem in big cities.|environment, population, solution
congested|adj|/kənˈdʒestɪd/|tắc nghẽn, đông nghẹt|The roads are always congested at rush hour.|reliable, crowded, peaceful
crowded|adj|/ˈkraʊdɪd/|đông đúc|The market is crowded at weekends.|congested, empty, liveable
skyscraper|n|/ˈskaɪskreɪpə(r)/|tòa nhà chọc trời|There are many skyscrapers in the city centre.|downtown, cottage, facility
infrastructure|n|/ˈɪnfrəstrʌktʃə(r)/|cơ sở hạ tầng|The city is improving its infrastructure.|environment, skyscraper, facility
reliable|adj|/rɪˈlaɪəbl/|đáng tin cậy|The bus service here is cheap and reliable.|sustainable, convenient, congested
liveable|adj|/ˈlɪvəbl/|đáng sống|Da Nang is one of the most liveable cities in Viet Nam.|reliable, crowded, sustainable
downtown|n|/ˌdaʊnˈtaʊn/|trung tâm thành phố|We went shopping downtown yesterday.|countryside, suburb, skyscraper
commute|v|/kəˈmjuːt/|đi lại (đi làm, đi học hằng ngày)|My parents commute to work by metro.|browse, herd, travel
metropolitan|adj|/ˌmetrəˈpɒlɪtən/|thuộc đô thị lớn|Ha Noi is a busy metropolitan area.|picturesque, rural, liveable`,
    grammar: `# Unit 2 – City Life: So sánh kép (Double comparatives)

## 1. Càng ngày càng…
- Tính từ ngắn: **adj-er and adj-er** → The city is getting **bigger and bigger**.
- Tính từ dài: **more and more + adj** → Life is **more and more expensive**.

## 2. Càng… càng…
**The + so sánh hơn + S + V, the + so sánh hơn + S + V**
- **The more** people move to the city, **the more congested** the roads become.
- **The sooner** you leave, **the earlier** you arrive.

> 🏙️ Mẹo nhớ: hai vế đều bắt đầu bằng **THE**.`,
  },
];

/**
 * Demo teacher account for testing: login "thayhuy" / password "thayhuy123", class code THAYHUY.
 * passwordHash = sha256("inkwell:thayhuy:thayhuy123") — Local Demo only (Supabase uses bcrypt in teacher_secrets).
 */
/** id used by v0.5 Local Demo caches (migrated on load) */
export const LEGACY_DEMO_TEACHER_ID = 'gv-thayhuy';

export const DEMO_TEACHER: Teacher = {
  /** same UUID as the auth.users row created by supabase/schema.sql, so seeded data belongs to this account in the cloud too */
  id: '0a1b2c3d-0000-4000-8000-0000000000a1',
  name: 'Thầy Huy',
  username: 'thayhuy',
  code: 'THAYHUY',
  createdAt: Date.UTC(2026, 9, 1),
  passwordHash: 'e34ba1a23e1e0d46c8633d9b69a32095fcfa7ea827259ee780c735c32f343a6f',
};

const STUDENT_COLORS = ['#D97736', '#3B7A57', '#8A6BB8', '#3A7CA5', '#C85A53', '#B08A2E'];

const DAY = 86400000;

export function buildSeed(): DB {
  const now = Date.now();
  const units: Unit[] = [];
  const words: Word[] = [];
  const byKey: Record<string, Word[]> = {};

  UNITS.forEach((u, ui) => {
    const unitId = `u${u.key}`;
    units.push({
      id: unitId,
      grade: u.grade,
      number: u.number,
      title: u.title,
      topic: u.topic,
      description: u.description,
      grammar: u.grammar,
      createdAt: now - (30 - ui) * DAY,
    });
    byKey[u.key] = [];
    u.rows
      .trim()
      .split('\n')
      .forEach((line, i) => {
        const [word, pos, ipa, meaning, example, ds] = line.split('|').map((s) => s.trim());
        const w: Word = {
          id: `w${u.key}-${i + 1}`,
          unitId,
          ownerStudentId: null,
          word,
          pos: pos as Pos,
          ipa,
          meaning,
          topic: u.topic,
          example,
          cloze: makeCloze(example, word),
          distractors: (ds || '').split(',').map((s) => s.trim()).filter(Boolean),
          createdAt: now - (30 - ui) * DAY,
        };
        words.push(w);
        byKey[u.key].push(w);
      });
  });

  const id = (key: string, n: number) => `w${key}-${n}`;

  const students: Student[] = [
    { id: 'st-minh-anh', slug: 'minh-anh', name: 'Nguyễn Minh Anh', grade: 8, unitIds: ['u8-1', 'u8-2', 'u8-3'], color: STUDENT_COLORS[0], createdAt: now - 20 * DAY, streakDays: 3, lastStudyDate: localDate(now - DAY), teacherId: DEMO_TEACHER.id, joinedVia: 'teacher' },
    { id: 'st-bao-ngoc', slug: 'bao-ngoc', name: 'Trần Bảo Ngọc', grade: 7, unitIds: ['u7-1', 'u7-2'], color: STUDENT_COLORS[1], createdAt: now - 18 * DAY, streakDays: 1, lastStudyDate: localDate(now - 4 * DAY), teacherId: DEMO_TEACHER.id, joinedVia: 'code' },
    { id: 'st-gia-huy', slug: 'gia-huy', name: 'Lê Gia Huy', grade: 9, unitIds: ['u9-1', 'u9-2'], color: STUDENT_COLORS[3], createdAt: now - 15 * DAY, streakDays: 5, lastStudyDate: localDate(now), teacherId: DEMO_TEACHER.id, joinedVia: 'code' },
  ];

  // Personal words (teacher-added directly to a profile)
  const personal: Word[] = [
    {
      id: 'wp-minh-anh-1', unitId: null, ownerStudentId: 'st-minh-anh', word: 'procrastinate', pos: 'v', ipa: '/prəˈkræstɪneɪt/',
      meaning: 'trì hoãn', topic: 'Từ bổ sung', example: 'Stop procrastinating and start your homework now.',
      cloze: 'Stop _______ and start your homework now.', distractors: ['concentrate', 'celebrate', 'communicate'], createdAt: now - 3 * DAY,
    },
    {
      id: 'wp-minh-anh-2', unitId: null, ownerStudentId: 'st-minh-anh', word: 'confident', pos: 'adj', ipa: '/ˈkɒnfɪdənt/',
      meaning: 'tự tin', topic: 'Từ bổ sung', example: 'She felt confident before the speaking test.',
      cloze: 'She felt _______ before the speaking test.', distractors: ['stressed', 'addicted', 'patient'], createdAt: now - 3 * DAY,
    },
    {
      id: 'wp-gia-huy-1', unitId: null, ownerStudentId: 'st-gia-huy', word: 'recycle', pos: 'v', ipa: '/ˌriːˈsaɪkl/',
      meaning: 'tái chế', topic: 'Từ bổ sung', example: 'We recycle plastic bottles at school.',
      cloze: 'We _______ plastic bottles at school.', distractors: ['preserve', 'commute', 'reduce'], createdAt: now - 2 * DAY,
    },
  ];
  words.push(...personal);

  const stats: Record<string, Record<string, WordStat>> = {
    'st-minh-anh': {},
    'st-bao-ngoc': {},
    'st-gia-huy': {},
  };

  const assignments: Assignment[] = [];

  // ── Minh Anh: 1 completed (Unit 1) + 1 pending (Unit 2)
  const ma1Words = byKey['8-1'].map((w) => w.id);
  const ma1: Assignment = {
    id: 'as-ma-1',
    teacherId: DEMO_TEACHER.id,
    studentId: 'st-minh-anh',
    title: 'Ôn tập Unit 1 – Leisure Time',
    kind: 'standard',
    sourceLabel: 'Lớp 8 · Unit 1',
    unitIds: ['u8-1'],
    filterStrategy: 'smart',
    wordIds: ma1Words,
    modes: ['match', 'quiz', 'type'],
    modeWordIds: {},
    status: 'completed',
    createdAt: now - 6 * DAY,
    acceptedAt: now - 6 * DAY + 3600e3,
    startedAt: now - 6 * DAY + 3700e3,
    completedAt: now - 6 * DAY + 3700e3 + 14 * 60e3,
    result: {
      totalWords: ma1Words.length,
      firstTryCorrect: ma1Words.length - 3,
      wrongCounts: { [id('8-1', 4)]: 3, [id('8-1', 9)]: 2, [id('8-1', 2)]: 1 },
      firstMissed: [id('8-1', 4), id('8-1', 9), id('8-1', 2)],
      retryCount: 2,
      activeMs: 12 * 60e3 + 40e3,
    },
    seenByStudent: true,
  };
  applyResultToStats(stats['st-minh-anh'], ma1.wordIds, ma1.result!, ma1.completedAt!);
  assignments.push(ma1);

  assignments.push({
    id: 'as-ma-2',
    teacherId: DEMO_TEACHER.id,
    studentId: 'st-minh-anh',
    title: 'Từ mới Unit 2 – Life in the Countryside',
    kind: 'standard',
    sourceLabel: 'Lớp 8 · Unit 2',
    unitIds: ['u8-2'],
    filterStrategy: 'smart',
    wordIds: byKey['8-2'].slice(0, 10).map((w) => w.id),
    modes: ['match', 'quiz', 'type'],
    modeWordIds: {},
    status: 'pending',
    createdAt: now - 2 * 3600e3,
  });

  // ── Bảo Ngọc: completed Unit 1 with 2 weak words → pending 1-click weak review (2 words → edge case decoys)
  const bn1Words = byKey['7-1'].map((w) => w.id);
  const bn1: Assignment = {
    id: 'as-bn-1',
    teacherId: DEMO_TEACHER.id,
    studentId: 'st-bao-ngoc',
    title: 'Ôn tập Unit 1 – Hobbies',
    kind: 'standard',
    sourceLabel: 'Lớp 7 · Unit 1',
    unitIds: ['u7-1'],
    filterStrategy: 'smart',
    wordIds: bn1Words,
    modes: ['match', 'quiz', 'type'],
    modeWordIds: {},
    status: 'completed',
    createdAt: now - 4 * DAY,
    acceptedAt: now - 4 * DAY + 600e3,
    startedAt: now - 4 * DAY + 700e3,
    completedAt: now - 4 * DAY + 700e3 + 11 * 60e3,
    result: {
      totalWords: bn1Words.length,
      firstTryCorrect: bn1Words.length - 2,
      wrongCounts: { [id('7-1', 11)]: 2, [id('7-1', 9)]: 1 },
      firstMissed: [id('7-1', 11), id('7-1', 9)],
      retryCount: 1,
      activeMs: 10 * 60e3 + 5e3,
    },
    seenByStudent: true,
  };
  applyResultToStats(stats['st-bao-ngoc'], bn1.wordIds, bn1.result!, bn1.completedAt!);
  assignments.push(bn1);
  assignments.push({
    id: 'as-bn-2',
    teacherId: DEMO_TEACHER.id,
    studentId: 'st-bao-ngoc',
    title: 'Ôn lại 2 từ hay sai',
    kind: 'weak',
    sourceLabel: 'Từ hay sai',
    unitIds: [],
    filterStrategy: 'weak',
    wordIds: [id('7-1', 11), id('7-1', 9)],
    modes: ['match', 'quiz', 'type'],
    modeWordIds: {},
    status: 'pending',
    createdAt: now - 40 * 60e3,
  });

  // ── Gia Huy: completed City Life subset (environment ×3, sustainable ×2) + pending "Tổng tất cả"
  const gh1Words = byKey['9-2'].slice(0, 8).map((w) => w.id);
  const gh1: Assignment = {
    id: 'as-gh-1',
    teacherId: DEMO_TEACHER.id,
    studentId: 'st-gia-huy',
    title: 'Kiểm tra Unit 2 – City Life',
    kind: 'standard',
    sourceLabel: 'Lớp 9 · Unit 2',
    unitIds: ['u9-2'],
    filterStrategy: 'smart',
    wordIds: gh1Words,
    modes: ['quiz', 'type'],
    modeWordIds: {},
    status: 'completed',
    createdAt: now - 3 * DAY,
    acceptedAt: now - 3 * DAY + 300e3,
    startedAt: now - 3 * DAY + 400e3,
    completedAt: now - 3 * DAY + 400e3 + 9 * 60e3,
    result: {
      totalWords: gh1Words.length,
      firstTryCorrect: gh1Words.length - 3,
      wrongCounts: { [id('9-2', 1)]: 3, [id('9-2', 2)]: 2, [id('9-2', 4)]: 1 },
      firstMissed: [id('9-2', 1), id('9-2', 2), id('9-2', 4)],
      retryCount: 3,
      activeMs: 8 * 60e3 + 20e3,
    },
    seenByStudent: true,
  };
  applyResultToStats(stats['st-gia-huy'], gh1.wordIds, gh1.result!, gh1.completedAt!);
  assignments.push(gh1);
  assignments.push({
    id: 'as-gh-2',
    teacherId: DEMO_TEACHER.id,
    studentId: 'st-gia-huy',
    title: 'Tổng ôn Unit 1 + Unit 2',
    kind: 'standard',
    sourceLabel: 'Tổng tất cả',
    unitIds: ['u9-1', 'u9-2'],
    filterStrategy: 'smart',
    wordIds: [...byKey['9-1'].slice(0, 6).map((w) => w.id), id('9-2', 9), id('9-2', 10), 'wp-gia-huy-1', id('9-2', 1)],
    modes: ['type', 'quiz'],
    modeWordIds: {},
    status: 'pending',
    createdAt: now - 15 * 60e3,
  });

  return {
    version: 1,
    units,
    words,
    students,
    teachers: [{ ...DEMO_TEACHER }],
    assignments,
    stats,
    runs: {},
    settings: {
      apiKey: '',
      model: 'claude-opus-5-5',
      voice: 'en-US',
      autoSpeak: true,
      sfx: true,
      ambient: { on: false, volume: 0.15, mode: 'piano' },
    },
  };
}

export { STUDENT_COLORS };
