import type { Book, Bookmark, Highlight, ReadingProgress } from '../types/ebook';

const BASE_TIME = new Date('2026-11-20T09:00:00Z').getTime();

export const SAMPLE_BOOKS: Book[] = [
  {
    id: 'book-starry-night',
    title: '하늘과 바람과 별과 시',
    author: '윤동주',
    category: '한국 시선',
    year: '1948',
    description:
      '부끄러움과 성찰, 그리고 맑은 서정으로 밤하늘을 올려다보았던 시인 윤동주의 대표 시편과 산문을 정갈하게 엮은 판본입니다.',
    coverUrl: '/src/assets/images/cover_starry_night_poetry_1795673163900.jpg',
    coverTone: '#1F2F42',
    source: 'curated',
    format: 'EDITION',
    addedAt: BASE_TIME + 5000,
    chapters: [
      {
        id: 'starry-ch-1',
        title: '1장. 서시와 자화상',
        subtitle: '어두운 시대 속에서 끝내 맑은 마음을 지켜 내려던 첫 노래',
        paragraphs: [
          {
            id: 'starry-ch1-p1',
            text: '죽는 날까지 하늘을 우러러 한 점 부끄럼이 없기를, 잎새에 이는 바람에도 나는 괴로워했다. 별을 노래하는 마음으로 모든 죽어 가는 것을 사랑해야지. 그리고 나한테 주어진 길을 걸어가야겠다.',
            type: 'poem',
          },
          {
            id: 'starry-ch1-p2',
            text: '오늘 밤에도 별이 바람에 스치운다. 시인은 거창한 구호 대신 나뭇잎을 흔드는 미풍 앞에서도 스스로의 양심을 되묻는 섬세한 감수성으로 첫 페이지를 연다.',
          },
          {
            id: 'starry-ch1-p3',
            text: '산모퉁이를 돌아 논가 외딴 우물을 홀로 찾아가선 가만히 들여다봅니다. 우물 속에는 달이 밝고 구름이 흐르고 하늘이 펼치고 파아란 바람이 불고 가을이 있습니다.',
          },
          {
            id: 'starry-ch1-p4',
            text: '그리고 한 사나이가 있습니다. 어쩐지 그 사나이가 미워져 돌아갑니다. 돌아가다 생각하니 그 사나이가 가엾어집니다. 도로 가 들여다보니 사나이는 그대로 있습니다.',
          },
          {
            id: 'starry-ch1-p5',
            text: '다시 그 사나이가 미워져 돌아갑니다. 돌아가다 생각하니 그 사나이가 그리워집니다. 우물 속에는 달이 밝고 구름이 흐르고 하늘이 펼치고 파아란 바람이 불고 가을이 있고 추억처럼 사나이가 있습니다.',
          },
          {
            id: 'starry-ch1-p6',
            text: '우물은 바깥의 풍경을 비추는 거울인 동시에 자기 내면을 들여다보는 고요한 창이다. 미움과 연민, 그리고 끝내 남는 그리움의 순환 속에서 시인의 자아는 조금씩 단단해진다.',
          },
        ],
      },
      {
        id: 'starry-ch-2',
        title: '2장. 별 헤는 밤',
        subtitle: '계절이 지나가는 하늘 아래, 부르지 못한 이름들을 하나씩 세며',
        paragraphs: [
          {
            id: 'starry-ch2-p1',
            text: '계절이 지나가는 하늘에는 가을로 가득 차 있습니다. 나는 아무 걱정도 없이 가을 속의 별들을 다 헤일 듯합니다.',
          },
          {
            id: 'starry-ch2-p2',
            text: '가슴 속에 하나 둘 새겨지는 별을 이제 다 못 헤는 것은 쉬이 아침이 오는 까닭이요, 내일 밤이 남은 까닭이요, 아직 나의 청춘이 다하지 않은 까닭입니다.',
          },
          {
            id: 'starry-ch2-p3',
            text: '별 하나에 추억과 별 하나에 사랑과 별 하나에 쓸쓸함과 별 하나에 동경과 별 하나에 시와 별 하나에 어머니, 어머니.',
            type: 'quote',
          },
          {
            id: 'starry-ch2-p4',
            text: '어머님, 나는 별 하나에 아름다운 말 한마디씩 불러 봅니다. 소학교 때 책상을 같이 했던 아이들의 이름과, 패, 경, 옥 이런 이국 소녀들의 이름과, 벌써 아기 어머니 된 계집애들의 이름과, 가난한 이웃 사람들의 이름과, 비둘기, 강아지, 토끼, 노새, 노루, 프랑시스 잠, 라이너 마리아 릴케 이런 시인의 이름을 불러 봅니다.',
          },
          {
            id: 'starry-ch2-p5',
            text: '이네들은 너무나 멀리 있습니다. 별이 아스라이 멀듯이. 어머님, 그리고 당신은 멀리 북간도에 계십니다.',
          },
          {
            id: 'starry-ch2-p6',
            text: '나는 무엇인지 그리워 이 많은 별빛이 내린 언덕 위에 내 이름자를 써 보고 흙으로 덮어 버리었습니다. 딴은 밤을 새워 우는 벌레는 부끄러운 이름을 슬퍼하는 까닭입니다. 그러나 겨울이 지나고 나의 별에도 봄이 오면 무덤 위에 파란 잔디가 피어나듯이 내 이름자 묻힌 언덕 위에도 자랑처럼 풀이 무성할 게외다.',
          },
        ],
      },
      {
        id: 'starry-ch-3',
        title: '3장. 쉽게 씌어진 시',
        subtitle: '타국의 육첩방 창밖으로 밤비가 속삭이던 저녁의 고백',
        paragraphs: [
          {
            id: 'starry-ch3-p1',
            text: '창밖에 밤비가 속살거려 육첩방은 남의 나라. 시인이란 슬픈 천명인 줄 알면서도 한 줄 시를 적어 볼까.',
          },
          {
            id: 'starry-ch3-p2',
            text: '땀내와 사랑내 포근히 품긴 보내 주신 학비 봉투를 받아 대학 노트를 끼고 늙은 교수의 강의 들으러 간다. 생각해 보면 어린 때 동무들 하나, 둘, 죄다 잃어버리고 나는 무얼 바라 나는 다만, 홀로 침전하는 것일까?',
          },
          {
            id: 'starry-ch3-p3',
            text: '인생은 살기 어렵다는데 시가 이렇게 쉽게 씌어지는 것은 부끄러운 일이다.',
            type: 'quote',
          },
          {
            id: 'starry-ch3-p4',
            text: '등불을 밝혀 어둠을 조금 내몰고, 시대처럼 올 아침을 기다리는 최후의 나. 나는 나에게 작은 손을 내밀어 눈물과 위안으로 잡는 최초의 악수.',
          },
          {
            id: 'starry-ch3-p5',
            text: '현실의 무기력함과 이상 사이의 간극을 직시하면서도, 끝내 스스로에게 먼저 손을 내미는 화해의 몸짓이 이 시를 오래도록 읽히게 만든다.',
          },
        ],
      },
    ],
  },
  {
    id: 'book-camellia-spring',
    title: '동백꽃과 봄봄',
    author: '김유정',
    category: '한국 단편소설',
    year: '1936',
    description:
      '강원도 산골 마을의 해학적인 일상과 풋풋한 감정을 구수한 토속어와 생생한 리듬으로 그려 낸 김유정의 대표 단편선입니다.',
    coverUrl: '/src/assets/images/cover_camellia_spring_1795673163531.jpg',
    coverTone: '#6E2E35',
    source: 'curated',
    format: 'EDITION',
    addedAt: BASE_TIME + 4000,
    chapters: [
      {
        id: 'camellia-ch-1',
        title: '1장. 동백꽃 — 감자와 수탉',
        subtitle: '느닷없는 점순이의 감자 한 알에서 시작된 봄날의 실랑이',
        paragraphs: [
          {
            id: 'camellia-ch1-p1',
            text: '오늘도 또 우리 수탉이 막 쪼이었다. 내가 점심을 먹고 나무를 하러 갈 양으로 나올 때이었다. 산으로 올라서려니까 등 뒤에서 푸드덕푸드덕 하고 닭의 횃소리가 야단이다.',
          },
          {
            id: 'camellia-ch1-p2',
            text: '깜짝 놀라서 고개를 돌려 보니 아니나 다르랴, 두 놈이 또 얼리었다. 점순네 수탉은 덩저리가 작고도 험상궂게 생긴 놈인데, 우리 수탉이 벼슬에서 피를 뚝뚝 흘리면서도 어쩔 줄을 모르고 쩔쩔매고 있었다.',
          },
          {
            id: 'camellia-ch1-p3',
            text: '나흘 전 감자 조각만 하더라도 나는 저에게 조금도 잘못한 것이 없다. 울타리를 엮고 있는데 점순이가 살금살금 다가오더니 행주치마 속에서 굵은 감자 세 개를 불쑥 내밀며 "느 집엔 이거 없지?" 하고 생색을 냈던 것이다.',
          },
          {
            id: 'camellia-ch1-p4',
            text: '그때 내가 고맙게 받아먹었으면 아무 일도 없었을 것을, 공연히 퉁명스럽게 "너나 먹어라" 하고 돌아선 바람에 점순이의 눈꼬리가 매섭게 치켜올라가고 말았다.',
          },
          {
            id: 'camellia-ch1-p5',
            text: '봄바람이 산비탈을 스쳐 지날 때마다 노란 생강나무 꽃이 산골짜기마다 흐드러지게 피어올랐다. 이 고장에서는 그 알싸하고 향긋한 꽃을 모두 동백꽃이라 불렀다.',
          },
        ],
      },
      {
        id: 'camellia-ch-2',
        title: '2장. 노란 동백꽃 속으로',
        subtitle: '고추장까지 먹인 수탉 싸움 끝에 찾아온 알싸한 봄의 화해',
        paragraphs: [
          {
            id: 'camellia-ch2-p1',
            text: '나는 부엌으로 들어가 고추장 한 접시를 떠다가 우리 수탉 주둥이에 잔뜩 발라 주었다. 한 번만 이겨 보라는 심산이었으나, 정작 마당에 내려놓으니 우리 수탉은 여전히 맥을 못 추고 꽁무니를 뺐다.',
          },
          {
            id: 'camellia-ch2-p2',
            text: '화가 치밀어 오른 내가 나무 지게를 내려놓고 몽둥이를 들어 점순네 큰 수탉을 단매에 때려눕히고 말았을 때, 나는 비로소 큰일이 났구나 싶어 등골이 서늘해졌다.',
          },
          {
            id: 'camellia-ch2-p3',
            text: '점순이는 눈을 똑바로 뜨고 다가오더니 "그럼 너 이담부텀 안 그럴 테냐?" 하고 다그쳤다. 내가 그저 고개를 끄덕이자, 그제야 웃음을 참지 못한 점순이와 함께 노란 동백꽃 덤불 속으로 폭 파묻혀 버렸다.',
          },
          {
            id: 'camellia-ch2-p4',
            text: '그리고 뭣에 떠다밀렸는지 나의 어깨를 짚은 채 그대로 퍽 쓰러진다. 그 바람에 나의 몸뚱이도 겹쳐서 쓰러지며 한창 피어 퍼드러진 노란 동백꽃 속으로 푹 파묻혀 버렸다. 알싸한, 그리고 향긋한 그 냄새에 나는 땅이 꺼지는 듯이 온 정신이 고만 아찔하였다.',
            type: 'quote',
          },
        ],
      },
      {
        id: 'camellia-ch-3',
        title: '3장. 봄봄 — 키가 자라야 혼례를',
        subtitle: '삼 년 칠 개월째 데릴사위로 일하면서도 성례 날짜만 기다리는 나날',
        paragraphs: [
          {
            id: 'camellia-ch3-p1',
            text: '"장인님! 인젠 저..." 내가 이렇게 입을 떼면 장인님은 어김없이 마당 한가운데로 점순이를 불러 세우고는 "어디, 키가 좀 컸나 보자" 하며 턱을 쓱 쓸어내렸다.',
          },
          {
            id: 'camellia-ch3-p2',
            text: '올봄에도 콩밭을 갈고 논두렁을 다듬으며 뼈가 휘도록 일을 했지만, 장인님 눈에는 점순이의 키가 한 치도 자라지 않은 모양이었다. 마을 사람들은 그저 장인님이 공짜 머슴을 오래 부려 먹으려는 속셈이라며 혀를 찼다.',
          },
          {
            id: 'camellia-ch3-p3',
            text: '산 너머에서 뻐꾸기 소리가 아련히 울려 퍼지고 밭고랑에 아지랑이가 피어오르는 봄날, 나는 끝내 장인님의 바짓가랑이를 붙잡고 구장님 댁으로 따지러 가자며 실랑이를 벌이게 된다.',
          },
        ],
      },
    ],
  },
  {
    id: 'book-buckwheat',
    title: '메밀꽃 필 무렵',
    author: '이효석',
    category: '한국 단편소설',
    year: '1936',
    description:
      '여름 장터를 떠도는 장돌뱅이 허 생원이 달빛 아래 소금을 뿌린 듯 하얗게 핀 메밀꽃 길을 걸으며 옛 인연을 되짚는 서정 소설입니다.',
    coverUrl: '/src/assets/images/cover_buckwheat_moonlight_1795673163961.jpg',
    coverTone: '#2E3B46',
    source: 'curated',
    format: 'EDITION',
    addedAt: BASE_TIME + 3000,
    chapters: [
      {
        id: 'buckwheat-ch-1',
        title: '1장. 봉평 장터의 여름',
        subtitle: '파장 무렵 햇볕이 기울고, 당나귀 방울 소리가 길을 재촉하던 오후',
        paragraphs: [
          {
            id: 'buckwheat-ch1-p1',
            text: '여름 장이란 애시당초에 글러서, 해는 아직 중천에 있건만 장판은 벌써 쓸쓸하고 더운 햇발이 벌여 놓은 전 휘장 밑으로 등줄기를 훅훅 볶는다.',
          },
          {
            id: 'buckwheat-ch1-p2',
            text: '허 생원은 왼손잡이인 데다 얼굴에 얽은 자국이 많아 평생 변변한 인연 하나 없이 이십 년째 강원도 산골 장터를 떠돌았다. 그의 유일한 벗은 반평생을 함께 늙어 온 늙은 당나귀뿐이었다.',
          },
          {
            id: 'buckwheat-ch1-p3',
            text: '장터의 술집 충주집에서 젊은 장돌뱅이 동이와 잠시 언성이 높아졌지만, 동이가 당나귀를 정성껏 보살피는 모습을 본 뒤 허 생원의 마음은 이내 누그러졌다.',
          },
        ],
      },
      {
        id: 'buckwheat-ch-2',
        title: '2장. 달빛 아래 메밀밭',
        subtitle: '산허리는 온통 메밀밭이어서 피기 시작한 꽃이 소금을 뿌린 듯이',
        paragraphs: [
          {
            id: 'buckwheat-ch2-p1',
            text: '밤중을 지난 무렵인지 죽은 듯이 고요한 속에서 짐승 같은 달의 숨소리가 손에 잡힐 듯이 들리며, 콩포기와 옥수수 잎새가 한층 달에 푸르게 젖었다.',
          },
          {
            id: 'buckwheat-ch2-p2',
            text: '산허리는 온통 메밀밭이어서 피기 시작한 꽃이 소금을 뿌린 듯이 흐붓한 달빛에 숨이 막힐 지경이다. 붉은 대궁이 향기같이 애잔하고 나귀들의 걸음도 시원하다.',
            type: 'quote',
          },
          {
            id: 'buckwheat-ch2-p3',
            text: '허 생원은 밤길을 나란히 걷는 조선달과 동이에게 자신의 평생에 단 한 번뿐이었던 봉평 물레방앗간의 여름밤 이야기를 조용히 꺼내 놓았다. 달빛이 유난히 환하던 그 밤, 성 서방네 처녀와 나눈 짧은 인연은 수십 년이 지나도 잊히지 않는 등불처럼 가슴에 남아 있었다.',
          },
          {
            id: 'buckwheat-ch2-p4',
            text: '이야기를 듣던 동이 역시 제 어머니의 고향이 바로 봉평이며, 아버지 얼굴도 모른 채 자랐다는 사연을 담담히 털어놓았다. 개울을 건너다 발을 헛디딘 허 생원을 동이가 번쩍 업어 주었을 때, 허 생원의 등 뒤로 따뜻한 온기가 전해졌다.',
          },
        ],
      },
      {
        id: 'buckwheat-ch-3',
        title: '3장. 왼손잡이의 걸음',
        subtitle: '제천 장으로 향하는 새벽길, 나귀가 앞장서고 두 사람이 나란히 걷다',
        paragraphs: [
          {
            id: 'buckwheat-ch3-p1',
            text: '개울 건너편에서 다시 짐을 추스르던 허 생원은 문득 동이가 채찍을 쥐고 있는 손이 왼손임을 알아차렸다. 걸음걸이 하나까지도 어딘가 모르게 닮아 있었다.',
          },
          {
            id: 'buckwheat-ch3-p2',
            text: '허 생원은 아무 말도 묻지 않은 채 그저 "나도 제천 장에 들러야겠네" 하고 중얼거렸다. 맑은 밤공기 속에서 당나귀의 방울 소리가 한결 경쾌하게 산골짜기로 울려 퍼졌다.',
          },
        ],
      },
    ],
  },
  {
    id: 'book-little-prince',
    title: '어린 왕자',
    author: '앙투안 드 생텍쥐페리',
    category: '세계 고전',
    year: '1943',
    description:
      '사하라 사막에 불시착한 비행사가 아주 작은 별에서 온 어린 왕자를 만나 사랑과 관계, 그리고 눈에 보이지 않는 본질을 배워 가는 이야기입니다.',
    coverUrl: '/src/assets/images/cover_little_prince_1795673165572.jpg',
    coverTone: '#495A72',
    source: 'curated',
    format: 'EDITION',
    addedAt: BASE_TIME + 2000,
    chapters: [
      {
        id: 'prince-ch-1',
        title: '1장. 보아 뱀과 양',
        subtitle: '어른들은 모자라고 말했지만, 그것은 코끼리를 삼킨 보아 뱀이었다',
        paragraphs: [
          {
            id: 'prince-ch1-p1',
            text: '내가 여섯 살 적에 원시림에 관한 책에서 굉장한 그림을 하나 본 적이 있다. 커다란 맹수를 통째로 삼키고 있는 보아 뱀 그림이었다. 나는 색연필로 내 첫 번째 그림을 그려 어른들에게 보여 주며 무섭지 않느냐고 물었다.',
          },
          {
            id: 'prince-ch1-p2',
            text: '어른들은 "모자가 뭐가 무섭니?" 하고 대답했다. 그들은 언제나 설명이 필요했다. 나는 속이 보이도록 다시 그려 보여 주었지만 어른들은 그림 따위는 그만두고 지리와 역사, 산수와 문법에나 관심을 가지라고 충고했다.',
          },
          {
            id: 'prince-ch1-p3',
            text: '그로부터 오랜 세월이 흘러 비행사가 된 나는 사하라 사막 한가운데에 불시착하게 되었다. 해가 뜰 무렵, 이상하고도 맑은 목소리가 나를 깨웠다. "저기... 양 한 마리만 그려 줘!"',
          },
          {
            id: 'prince-ch1-p4',
            text: '몇 번의 실패 끝에 나는 구멍이 세 개 뚫린 상자를 하나 그려 주며 말했다. "네가 원하는 양은 이 상자 안에 들어 있단다." 그러자 어린 왕자의 얼굴이 환하게 빛났다.',
          },
        ],
      },
      {
        id: 'prince-ch-2',
        title: '2장. 소행성 B-612와 장미',
        subtitle: '작은 별에 피어난 단 한 송이 꽃을 위해 유리 덮개를 씌워 주며',
        paragraphs: [
          {
            id: 'prince-ch2-p1',
            text: '어린 왕자가 살던 별은 집 한 채보다 겨우 조금 더 클 뿐이었다. 의자를 몇 걸음만 옮기면 하루에도 마흔네 번이나 해 질 녘을 바라볼 수 있는 아주 작은 별이었다.',
          },
          {
            id: 'prince-ch2-p2',
            text: '어느 날 그 별에 어디선가 날아온 씨앗 하나가 싹을 틔웠다. 오랜 단장 끝에 모습을 드러낸 장미는 눈부시게 아름다웠지만, 까다롭고 허영심이 많아 어린 왕자를 자주 당황하게 만들었다.',
          },
          {
            id: 'prince-ch2-p3',
            text: '별을 떠나온 뒤에야 어린 왕자는 깨달았다. 장미의 가시 돋친 말이 아니라, 그 꽃이 내뿜던 향기와 빛깔을 보아야 했다는 것을. 사랑을 이해하기에는 그때 자신이 너무 어렸다는 것을.',
          },
        ],
      },
      {
        id: 'prince-ch-3',
        title: '3장. 여우와의 길들임',
        subtitle: '가장 중요한 것은 눈에 보이지 않아, 마음으로 보아야 잘 보인단다',
        paragraphs: [
          {
            id: 'prince-ch3-p1',
            text: '지구에 도착해 오천 송이의 장미가 핀 정원을 보고 절망하던 어린 왕자 앞에 사과나무 아래서 여우 한 마리가 나타났다. 여우는 자신과 놀고 싶다면 먼저 자신을 길들여 달라고 말했다.',
          },
          {
            id: 'prince-ch3-p2',
            text: '"길들인다는 건 관계를 맺는다는 뜻이야. 네가 나를 길들이면 우리는 서로에게 이 세상에서 오직 하나뿐인 존재가 되는 거지. 네가 오후 네 시에 온다면 나는 세 시부터 행복해지기 시작할 거야."',
          },
          {
            id: 'prince-ch3-p3',
            text: '네 장미꽃이 그토록 소중한 이유는 네가 그 꽃을 위해 공들인 시간 때문이야. 너는 네가 길들인 것에 대해 언제까지나 책임이 있어. 가장 중요한 것은 눈에 보이지 않는단다.',
            type: 'quote',
          },
        ],
      },
      {
        id: 'prince-ch-4',
        title: '4장. 사막의 우물과 별빛',
        subtitle: '사막이 아름다운 것은 어딘가에 우물을 숨기고 있기 때문이다',
        paragraphs: [
          {
            id: 'prince-ch4-p1',
            text: '비행기 고장으로 물이 다 떨어져 가던 여덟째 날 밤, 우리는 별빛 아래서 우물을 찾아 사막을 걸었다. 어린 왕자는 모래 언덕을 바라보며 나지막이 말했다. "사막이 아름다운 것은 어딘가에 우물을 숨기고 있기 때문이야."',
          },
          {
            id: 'prince-ch4-p2',
            text: '동틀 녘 마침내 발견한 우물의 물은 단순한 음료가 아니었다. 별빛 아래서의 걸음과 도르래의 노래, 그리고 두 팔의 수고로 길어 올린 하나의 선물이었다.',
          },
          {
            id: 'prince-ch4-p3',
            text: '"밤에 하늘을 바라보게 될 때, 내가 그 별들 중 하나에 살고 있을 테니까, 내가 그 별들 중 하나에서 웃고 있을 테니까, 아저씨에겐 모든 별들이 다 웃고 있는 것처럼 보일 거야. 아저씨는 웃을 줄 아는 별들을 갖게 되는 거지!"',
          },
        ],
      },
    ],
  },
  {
    id: 'book-architecture-light',
    title: '여백의 건축과 빛의 사유',
    author: '한서윤',
    category: '건축 · 디자인 에세이',
    year: '2025',
    description:
      '재료의 결, 벽을 스치는 오후의 빛, 그리고 책의 판면과 건축 공간이 공유하는 여백의 미학을 탐구하는 디자인 모노그래프입니다.',
    coverUrl: '/src/assets/images/cover_architecture_light_1795673165390.jpg',
    coverTone: '#4D453B',
    source: 'curated',
    format: 'EDITION',
    addedAt: BASE_TIME + 1000,
    chapters: [
      {
        id: 'arch-ch-1',
        title: '1장. 빛이 머무는 벽',
        subtitle: '비어 있는 벽면이 하루의 시간을 기록하는 방식에 대하여',
        paragraphs: [
          {
            id: 'arch-ch1-p1',
            text: '좋은 공간은 무언가를 끊임없이 채워 넣을 때가 아니라, 빛이 내려앉을 수 있는 적당한 비움을 남길 때 비로소 숨을 쉬기 시작한다. 회벽이나 석회석의 미세한 요철은 오전의 차가운 빛과 오후의 기울어진 햇살을 서로 다른 표정으로 받아낸다.',
          },
          {
            id: 'arch-ch1-p2',
            text: '건축에서 그림자는 빛의 결핍이 아니라 빛의 형태를 드러내는 윤곽선이다. 창틀이 바닥 위에 그어 놓는 대각선의 경계는 시계 없이도 계절의 높이와 오후의 깊이를 알려 준다.',
          },
          {
            id: 'arch-ch1-p3',
            text: '우리가 어떤 방에 들어섰을 때 이유 모를 평온함을 느낀다면, 그것은 대개 시선을 붙잡는 과장된 장식 덕분이 아니라 눈이 잠시 쉴 수 있는 조용한 여백이 확보되어 있기 때문이다.',
          },
        ],
      },
      {
        id: 'arch-ch-2',
        title: '2장. 종이와 활자의 온도',
        subtitle: '읽기 좋은 한 페이지의 비례는 결국 편안한 방의 비례와 닮아 있다',
        paragraphs: [
          {
            id: 'arch-ch2-p1',
            text: '책의 판면을 설계하는 일은 작은 건축을 짓는 일과 다르지 않다. 본문이 차지하는 면적과 그 둘레를 감싸는 여백의 비례, 글줄 사이의 호흡, 그리고 문단이 끝날 때의 짧은 침묵이 독자의 시선 속도를 결정한다.',
          },
          {
            id: 'arch-ch2-p2',
            text: '한 줄에 너무 많은 글자가 빼곡히 들어가면 눈은 다음 줄을 찾느라 쉽게 피로해지고, 행간이 지나치게 좁으면 문장 사이의 숨결이 막혀 버린다. 65자 안팎의 안정된 글줄과 넉넉한 행간은 생각이 머물 자리를 만들어 준다.',
            type: 'quote',
          },
          {
            id: 'arch-ch2-p3',
            text: '디지털 화면 위에서도 마찬가지다. 순백의 강한 눈부심을 한 톤 낮춘 미색 종이 바탕이나, 밤의 시야를 배려한 부드러운 먹색 야간 모드는 독서를 기능적 소비가 아닌 느긋한 사유의 시간으로 되돌려 놓는다.',
          },
        ],
      },
      {
        id: 'arch-ch-3',
        title: '3장. 밑줄과 여백의 기록',
        subtitle: '독자가 남긴 한 줄의 메모가 책을 비로소 자신의 서재로 완성한다',
        paragraphs: [
          {
            id: 'arch-ch3-p1',
            text: '오래된 책을 다시 펼쳐 들었을 때 가장 먼저 시선이 머무는 곳은 활자 자체가 아니라, 예전의 내가 그어 둔 연필 밑줄과 여백에 적어 둔 짧은 메모다.',
          },
          {
            id: 'arch-ch3-p2',
            text: '같은 문장이라도 계절과 나이에 따라 전혀 다른 울림으로 다가온다. 문장 위에 빛을 얹듯 가볍게 남긴 하이라이트와 그날의 생각 한 줄은, 훗날의 나에게 건네는 가장 조용하고 정확한 편지가 된다.',
          },
        ],
      },
    ],
  },
];

export const INITIAL_PROGRESS: Record<string, ReadingProgress> = {
  'book-starry-night': {
    bookId: 'book-starry-night',
    chapterIndex: 1,
    pageIndex: 0,
    scrollRatio: 0.35,
    percent: 44,
    lastReadAt: BASE_TIME + 90000,
  },
  'book-little-prince': {
    bookId: 'book-little-prince',
    chapterIndex: 2,
    pageIndex: 0,
    scrollRatio: 0.6,
    percent: 68,
    lastReadAt: BASE_TIME + 60000,
  },
  'book-buckwheat': {
    bookId: 'book-buckwheat',
    chapterIndex: 2,
    pageIndex: 0,
    scrollRatio: 1,
    percent: 100,
    lastReadAt: BASE_TIME + 45000,
  },
};

const SEED_QUOTE_1 =
  '별 하나에 추억과 별 하나에 사랑과 별 하나에 쓸쓸함과 별 하나에 동경과 별 하나에 시와 별 하나에 어머니, 어머니.';
const SEED_QUOTE_2 =
  '네 장미꽃이 그토록 소중한 이유는 네가 그 꽃을 위해 공들인 시간 때문이야.';

export const INITIAL_HIGHLIGHTS: Highlight[] = [
  {
    id: 'hl-seed-1',
    bookId: 'book-starry-night',
    chapterId: 'starry-ch-2',
    paragraphId: 'starry-ch2-p3',
    startOffset: 0,
    endOffset: SEED_QUOTE_1.length,
    selectedText: SEED_QUOTE_1,
    color: 'amber',
    note: '가을 밤마다 꼭 다시 소리 내어 읽고 싶은 구절. 단어를 나열할 뿐인데도 깊은 리듬이 생긴다.',
    createdAt: BASE_TIME + 85000,
    updatedAt: BASE_TIME + 85000,
  },
  {
    id: 'hl-seed-2',
    bookId: 'book-little-prince',
    chapterId: 'prince-ch-3',
    paragraphId: 'prince-ch3-p3',
    startOffset: 0,
    endOffset: SEED_QUOTE_2.length,
    selectedText: SEED_QUOTE_2,
    color: 'sage',
    note: '관계의 가치는 결국 함께 보낸 시간과 정성에서 비롯된다는 문장.',
    createdAt: BASE_TIME + 55000,
    updatedAt: BASE_TIME + 55000,
  },
];

export const INITIAL_BOOKMARKS: Bookmark[] = [
  {
    id: 'bm-seed-1',
    bookId: 'book-starry-night',
    chapterId: 'starry-ch-2',
    chapterIndex: 1,
    chapterTitle: '2장. 별 헤는 밤',
    excerpt: '계절이 지나가는 하늘에는 가을로 가득 차 있습니다.',
    createdAt: BASE_TIME + 86000,
  },
];
