import type { Pos } from './types';

/** Compact offline EN→VI dictionary used by the Smart Local fallback (word|pos|ipa|meaning). */
const RAW = `
picture|n|/ˈpɪktʃə(r)/|bức tranh, bức ảnh
painting|n|/ˈpeɪntɪŋ/|bức tranh (sơn, vẽ màu)
drawing|n|/ˈdrɔːɪŋ/|bức vẽ (bằng bút chì)
family|n|/ˈfæməli/|gia đình
school|n|/skuːl/|trường học
teacher|n|/ˈtiːtʃə(r)/|giáo viên
student|n|/ˈstjuːdnt/|học sinh, sinh viên
friend|n|/frend/|bạn bè
house|n|/haʊs/|ngôi nhà
city|n|/ˈsɪti/|thành phố
village|n|/ˈvɪlɪdʒ/|ngôi làng
river|n|/ˈrɪvə(r)/|dòng sông
mountain|n|/ˈmaʊntən/|ngọn núi
weather|n|/ˈweðə(r)/|thời tiết
festival|n|/ˈfestɪvl/|lễ hội
tradition|n|/trəˈdɪʃn/|truyền thống
culture|n|/ˈkʌltʃə(r)/|văn hóa
energy|n|/ˈenədʒi/|năng lượng
technology|n|/tekˈnɒlədʒi/|công nghệ
invention|n|/ɪnˈvenʃn/|phát minh
science|n|/ˈsaɪəns/|khoa học
experiment|n|/ɪkˈsperɪmənt/|thí nghiệm
holiday|n|/ˈhɒlədeɪ/|kỳ nghỉ
journey|n|/ˈdʒɜːni/|chuyến đi
museum|n|/mjuˈziːəm/|bảo tàng
library|n|/ˈlaɪbrəri/|thư viện
hospital|n|/ˈhɒspɪtl/|bệnh viện
neighbour|n|/ˈneɪbə(r)/|hàng xóm
character|n|/ˈkærəktə(r)/|nhân vật; tính cách
knowledge|n|/ˈnɒlɪdʒ/|kiến thức
opinion|n|/əˈpɪnjən/|ý kiến
advantage|n|/ədˈvɑːntɪdʒ/|lợi thế, ưu điểm
disadvantage|n|/ˌdɪsədˈvɑːntɪdʒ/|bất lợi, nhược điểm
solution|n|/səˈluːʃn/|giải pháp
problem|n|/ˈprɒbləm/|vấn đề
population|n|/ˌpɒpjuˈleɪʃn/|dân số
resource|n|/rɪˈzɔːs/|tài nguyên
waste|n|/weɪst/|rác thải
disaster|n|/dɪˈzɑːstə(r)/|thảm họa
earthquake|n|/ˈɜːθkweɪk/|động đất
flood|n|/flʌd/|lũ lụt
storm|n|/stɔːm/|cơn bão
volcano|n|/vɒlˈkeɪnəʊ/|núi lửa
planet|n|/ˈplænɪt/|hành tinh
space|n|/speɪs/|không gian, vũ trụ
robot|n|/ˈrəʊbɒt/|người máy
dream|n|/driːm/|giấc mơ, ước mơ
future|n|/ˈfjuːtʃə(r)/|tương lai
career|n|/kəˈrɪə(r)/|sự nghiệp
skill|n|/skɪl/|kỹ năng
equipment|n|/ɪˈkwɪpmənt/|thiết bị
vehicle|n|/ˈviːəkl/|phương tiện
traffic|n|/ˈtræfɪk/|giao thông
custom|n|/ˈkʌstəm/|phong tục
celebrate|v|/ˈselɪbreɪt/|tổ chức, kỷ niệm
protect|v|/prəˈtekt/|bảo vệ
reduce|v|/rɪˈdjuːs/|giảm bớt
reuse|v|/ˌriːˈjuːz/|tái sử dụng
recycle|v|/ˌriːˈsaɪkl/|tái chế
improve|v|/ɪmˈpruːv/|cải thiện
destroy|v|/dɪˈstrɔɪ/|phá hủy
explore|v|/ɪkˈsplɔː(r)/|khám phá
discover|v|/dɪˈskʌvə(r)/|phát hiện, khám phá
invent|v|/ɪnˈvent/|phát minh
create|v|/kriˈeɪt/|tạo ra
develop|v|/dɪˈveləp/|phát triển
decide|v|/dɪˈsaɪd/|quyết định
borrow|v|/ˈbɒrəʊ/|mượn
lend|v|/lend/|cho mượn
prepare|v|/prɪˈpeə(r)/|chuẩn bị
practise|v|/ˈpræktɪs/|luyện tập
practice|v|/ˈpræktɪs/|luyện tập
remember|v|/rɪˈmembə(r)/|nhớ
forget|v|/fəˈɡet/|quên
explain|v|/ɪkˈspleɪn/|giải thích
describe|v|/dɪˈskraɪb/|miêu tả
compare|v|/kəmˈpeə(r)/|so sánh
suggest|v|/səˈdʒest/|gợi ý, đề xuất
encourage|v|/ɪnˈkʌrɪdʒ/|khuyến khích
support|v|/səˈpɔːt/|ủng hộ, hỗ trợ
avoid|v|/əˈvɔɪd/|tránh
relax|v|/rɪˈlæks/|thư giãn
travel|v|/ˈtrævl/|đi du lịch
visit|v|/ˈvɪzɪt/|thăm
paint|v|/peɪnt/|sơn, vẽ
draw|v|/drɔː/|vẽ
cook|v|/kʊk/|nấu ăn
grow|v|/ɡrəʊ/|trồng; lớn lên
plant|v|/plɑːnt/|trồng (cây)
feed|v|/fiːd/|cho ăn
weave|v|/wiːv/|dệt
sew|v|/səʊ/|may, khâu
beautiful|adj|/ˈbjuːtɪfl/|đẹp
important|adj|/ɪmˈpɔːtnt/|quan trọng
interesting|adj|/ˈɪntrəstɪŋ/|thú vị
boring|adj|/ˈbɔːrɪŋ/|nhàm chán
exciting|adj|/ɪkˈsaɪtɪŋ/|hào hứng, thú vị
dangerous|adj|/ˈdeɪndʒərəs/|nguy hiểm
difficult|adj|/ˈdɪfɪkəlt/|khó khăn
easy|adj|/ˈiːzi/|dễ dàng
expensive|adj|/ɪkˈspensɪv/|đắt đỏ
cheap|adj|/tʃiːp/|rẻ
modern|adj|/ˈmɒdn/|hiện đại
traditional|adj|/trəˈdɪʃənl/|truyền thống
famous|adj|/ˈfeɪməs/|nổi tiếng
friendly|adj|/ˈfrendli/|thân thiện
helpful|adj|/ˈhelpfl/|hữu ích, hay giúp đỡ
careful|adj|/ˈkeəfl/|cẩn thận
noisy|adj|/ˈnɔɪzi/|ồn ào
quiet|adj|/ˈkwaɪət/|yên tĩnh
polluted|adj|/pəˈluːtɪd/|bị ô nhiễm
fresh|adj|/freʃ/|tươi, trong lành
delicious|adj|/dɪˈlɪʃəs/|ngon
excited|adj|/ɪkˈsaɪtɪd/|háo hức
relaxed|adj|/rɪˈlækst/|thư thái
bored|adj|/bɔːd/|chán
confident|adj|/ˈkɒnfɪdənt/|tự tin
generous|adj|/ˈdʒenərəs/|hào phóng
rural|adj|/ˈrʊərəl/|thuộc nông thôn
urban|adj|/ˈɜːbən/|thuộc đô thị
quickly|adv|/ˈkwɪkli/|nhanh chóng
slowly|adv|/ˈsləʊli/|chậm rãi
carefully|adv|/ˈkeəfəli/|cẩn thận
happily|adv|/ˈhæpɪli/|vui vẻ
usually|adv|/ˈjuːʒuəli/|thường thường
always|adv|/ˈɔːlweɪz/|luôn luôn
never|adv|/ˈnevə(r)/|không bao giờ
often|adv|/ˈɒfn/|thường xuyên
recently|adv|/ˈriːsntli/|gần đây
finally|adv|/ˈfaɪnəli/|cuối cùng
take up|phr|/teɪk ˈʌp/|bắt đầu (một sở thích)
give up|phr|/ɡɪv ˈʌp/|từ bỏ
look after|phr|/lʊk ˈɑːftə(r)/|chăm sóc
set up|phr|/set ˈʌp/|thành lập
turn off|phr|/tɜːn ˈɒf/|tắt
find out|phr|/faɪnd ˈaʊt/|tìm ra
between|prep|/bɪˈtwiːn/|ở giữa
behind|prep|/bɪˈhaɪnd/|phía sau
`;

export interface DictEntry {
  word: string;
  pos: Pos;
  ipa: string;
  meaning: string;
}

export const LOCAL_DICT: Map<string, DictEntry> = new Map(
  RAW.trim()
    .split('\n')
    .map((l) => {
      const [word, pos, ipa, meaning] = l.split('|');
      return [word.toLowerCase(), { word, pos: pos as Pos, ipa, meaning }];
    }),
);

export const COMMON_BY_POS: Record<string, string[]> = {
  n: ['picture', 'library', 'festival', 'energy', 'journey', 'museum', 'knowledge', 'solution', 'neighbour', 'tradition'],
  v: ['protect', 'improve', 'explore', 'prepare', 'describe', 'encourage', 'remember', 'support', 'develop', 'borrow'],
  adj: ['beautiful', 'important', 'dangerous', 'modern', 'famous', 'friendly', 'careful', 'expensive', 'quiet', 'fresh'],
  adv: ['quickly', 'slowly', 'carefully', 'happily', 'usually', 'recently', 'finally', 'often'],
  phr: ['take up', 'give up', 'look after', 'set up', 'turn off', 'find out'],
  prep: ['between', 'behind', 'above', 'under', 'beside'],
  pron: ['everyone', 'something', 'nobody', 'himself'],
  conj: ['although', 'because', 'unless', 'however'],
  det: ['every', 'several', 'another', 'few'],
  int: ['wow', 'oops', 'hooray', 'alas'],
};

/** Suffix-based part-of-speech guess when nothing else is known. */
export function guessPos(word: string): Pos {
  const w = word.trim().toLowerCase();
  if (/\s/.test(w)) return 'phr';
  if (/ly$/.test(w) && w.length > 4 && !/(friendly|lovely|lonely|family|ugly|silly|early|likely|lively|holy|supply|reply|apply|daily|elderly|bully|jelly|belly|holly|hilly)$/.test(w)) return 'adv';
  if (/(tion|sion|ment|ness|ity|ship|ance|ence|ism|ist|er|or|ure|age|hood|dom)$/.test(w)) return 'n';
  if (/(ful|ous|ive|able|ible|al|ic|less|ish|ent|ant|ed|ing|y)$/.test(w)) return 'adj';
  if (/(ise|ize|ify|ate|en)$/.test(w)) return 'v';
  return 'n';
}

export const VI_REGEX = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
