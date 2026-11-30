/* =========================================================
   data.js — 장애 지식 DB(해결 가이드), 학교 목록, 데모 데이터
   새 장애 유형을 추가하려면 FAULTS 배열에 항목을 하나 더 넣으면 됩니다.
   ========================================================= */

/* 설정: FastAPI 서버를 띄웠다면 주소를 넣으세요 (예: "http://localhost:8000")
   비워두면 브라우저 안의 분석 엔진(engine.js)이 대신 동작합니다. */
window.CONFIG = {
  API_BASE: "https://ai-netdoctor.onrender.com", // FastAPI 서버 주소가 있으면 "http://localhost:8000" 입력
  SITE_NAME: "AI 넷닥터",
  SUPABASE_REST_URL: "https://xqiserrafmkxzssvydrw.supabase.co/rest/v1",
  SUPABASE_KEY: "sb_publishable_KLcDmdZQFmh1RBTjvJf4uw_VUP1p5gx",
};

/* ---------- 장애 지식 DB ----------
   id        : 고유값
   name      : 장애 이름
   cat       : 무선 / 유선 / 서비스 / 장비
   keys      : 오류 메시지·증상에서 찾을 단어 (소문자로 비교)
   cause     : 원인 설명
   steps     : 비전문가용 단계별 해결 방법
   minutes   : 예상 해결 시간(분)
   level     : 쉬움 / 보통 / 어려움
   auto      : 원격 자동 복구 동작 이름 (없으면 null)
   onsite    : 현장 출동이 필요할 가능성이 높으면 true
*/
window.FAULTS = [
  {
    id: "dhcp", name: "IP 주소 자동 할당 실패 (DHCP)", cat: "유선·무선",
    keys: ["169.254", "apipa", "dhcp", "주소를 받", "주소 할당", "식별되지 않은 네트워크", "제한된 연결", "ip를 못", "ip 주소를 가져", "no ip", "lease", "dhcpdiscover", "임대"],
    cause: "DHCP 서버(또는 공유기)가 응답하지 않거나 주소 풀이 가득 차서 기기가 IP를 받지 못했습니다. 기기에 169.254로 시작하는 주소가 보이면 이 경우입니다.",
    steps: [
      "문제가 생긴 기기에서 와이파이(또는 랜선)를 끊었다가 다시 연결합니다.",
      "윈도우: 명령 프롬프트에서 ipconfig /release 후 ipconfig /renew 를 입력합니다.",
      "같은 교실의 다른 기기도 안 되는지 확인합니다. 여러 대가 동시에 안 되면 DHCP 서버 문제입니다.",
      "아래 '자동 복구 실행'으로 DHCP 서비스를 재시작하고 주소 풀을 정리합니다.",
      "재연결 후 IP가 10.x / 172.x / 192.168.x 로 정상 할당됐는지 확인합니다."
    ],
    minutes: 5, level: "쉬움", auto: "DHCP 서비스 재시작 및 주소 풀 정리", onsite: false
  },
  {
    id: "dns", name: "도메인 이름 확인 실패 (DNS)", cat: "서비스",
    keys: ["dns", "err_name_not_resolved", "dns_probe", "사이트를 찾을 수", "주소를 찾을 수", "nslookup", "name resolution", "server not found", "서버를 찾을 수", "도메인"],
    cause: "인터넷 연결은 살아 있지만 사이트 주소(도메인)를 IP로 바꿔 주는 DNS 서버가 응답하지 않습니다. IP로는 접속되는데 사이트 이름으로는 안 되는 것이 특징입니다.",
    steps: [
      "다른 사이트(예: 학교 홈페이지, 포털)도 열리지 않는지 확인합니다.",
      "명령 프롬프트에서 ipconfig /flushdns 로 DNS 캐시를 비웁니다.",
      "브라우저를 완전히 닫았다가 다시 엽니다.",
      "아래 '자동 복구 실행'으로 학교망 DNS 설정을 표준값으로 복구합니다.",
      "계속되면 지역 교육청 DNS 장애일 수 있으니 장애 이력에 남기고 관리자에게 알립니다."
    ],
    minutes: 5, level: "쉬움", auto: "DNS 서버 설정 표준값 복구", onsite: false
  },
  {
    id: "ap_down", name: "무선 AP 오프라인", cat: "무선",
    keys: ["ap", "와이파이 목록", "ssid", "무선 신호 없", "와이파이가 안 잡", "wifi 안", "와이파이 안", "무선랜이 안", "네트워크 이름이 안 보", "access point", "ap down", "disassociat", "와이파이가 사라"],
    cause: "교실 천장의 무선 AP가 꺼졌거나 응답하지 않아 와이파이 이름(SSID)이 보이지 않습니다. 정전·PoE 스위치 포트 문제·AP 멈춤이 주된 원인입니다.",
    steps: [
      "옆 교실에서는 같은 와이파이가 보이는지 확인합니다.",
      "천장 AP의 표시등을 확인합니다. 꺼져 있으면 전원(PoE) 문제, 주황/빨강이면 장비 오류입니다.",
      "아래 '자동 복구 실행'으로 AP를 원격 재부팅합니다. 약 2~3분 걸립니다.",
      "재부팅 후에도 표시등이 꺼져 있으면 현장 점검이 필요합니다."
    ],
    minutes: 8, level: "쉬움", auto: "AP 원격 재부팅 (PoE 포트 전원 재공급)", onsite: false
  },
  {
    id: "weak", name: "무선 신호 약함·채널 간섭", cat: "무선",
    keys: ["신호 약", "자꾸 끊", "끊겼다", "간헐적", "가끔 끊", "로밍", "roaming", "rssi", "채널", "간섭", "와이파이가 느", "수업 중에 끊", "중간중간", "interference", "low rssi", "utilization"],
    cause: "AP는 정상이지만 같은 채널을 쓰는 주변 AP와 간섭이 생기거나, 한 AP에 접속 기기가 몰려 연결이 자주 끊깁니다.",
    steps: [
      "끊기는 기기가 AP와 멀리 떨어져 있지 않은지 확인합니다(벽·철제 캐비닛 주의).",
      "가능하면 5GHz 와이파이(이름 끝 _5G)로 접속합니다.",
      "아래 '자동 복구 실행'으로 주변 AP 채널과 출력을 자동 재배치합니다.",
      "특정 시간(수업 시작 직후)에만 끊기면 접속 기기 수 초과일 수 있으니 이력을 남겨 증설을 검토합니다."
    ],
    minutes: 10, level: "보통", auto: "무선 채널·출력 자동 재배치", onsite: false
  },
  {
    id: "auth", name: "무선 인증 실패 (802.1X·비밀번호)", cat: "무선",
    keys: ["인증", "비밀번호", "암호", "802.1x", "radius", "eap", "authentication", "로그인 실패", "인증서", "연결할 수 없음", "자격 증명", "credentials"],
    cause: "와이파이 이름은 보이지만 비밀번호·계정·인증서가 맞지 않아 접속이 거부됩니다. 비밀번호 변경 후 기기에 이전 정보가 남아 있는 경우가 많습니다.",
    steps: [
      "기기의 와이파이 설정에서 해당 네트워크를 '저장 안 함(삭제)' 합니다.",
      "학교에서 안내한 최신 비밀번호(또는 계정)로 다시 접속합니다.",
      "기기 날짜·시간이 정확한지 확인합니다. 시간이 틀리면 인증서 오류가 납니다.",
      "여러 기기가 동시에 실패하면 인증 서버 문제이니 관리자에게 알립니다."
    ],
    minutes: 7, level: "쉬움", auto: null, onsite: false
  },
  {
    id: "conflict", name: "IP 주소 충돌", cat: "유선·무선",
    keys: ["충돌", "conflict", "duplicate", "중복", "같은 ip", "다른 장치가 이 ip", "arp"],
    cause: "같은 IP 주소를 두 기기가 동시에 쓰고 있습니다. 프린터·전자칠판처럼 IP를 수동으로 넣은 기기와 자동 할당 기기가 겹칠 때 자주 생깁니다.",
    steps: [
      "충돌 메시지가 뜬 기기를 재부팅해 새 주소를 받습니다.",
      "프린터·전자칠판 등 IP를 직접 입력한 장비가 최근 추가됐는지 확인합니다.",
      "아래 '자동 복구 실행'으로 충돌 주소를 찾아 예약 목록에서 제외하고 재할당합니다."
    ],
    minutes: 6, level: "보통", auto: "충돌 IP 탐지 후 예약 제외·재할당", onsite: false
  },
  {
    id: "link", name: "유선 연결 끊김 (케이블·포트)", cat: "유선",
    keys: ["케이블", "랜선", "lan", "link down", "updown", "changed state to down", "네트워크 케이블이 연결되지", "유선이 안", "포트", "랜 포트", "port down", "carrier"],
    cause: "랜선이 빠졌거나 손상됐고, 또는 스위치 포트가 비활성화됐습니다. 책상 이동·청소 후에 자주 생깁니다.",
    steps: [
      "PC 뒤와 벽면 랜 포트의 랜선이 '딸깍' 소리가 날 때까지 꽂혀 있는지 확인합니다.",
      "PC 랜 포트 옆 표시등(초록/주황)이 켜지는지 봅니다.",
      "다른 랜선으로 바꿔 꽂아 봅니다.",
      "아래 '자동 복구 실행'으로 스위치 포트를 재활성화합니다.",
      "그래도 표시등이 꺼져 있으면 벽 안 배선 문제일 수 있어 현장 점검이 필요합니다."
    ],
    minutes: 10, level: "보통", auto: "스위치 포트 재활성화 (shutdown / no shutdown)", onsite: true
  },
  {
    id: "loop", name: "네트워크 루프 (브로드캐스트 폭주)", cat: "유선",
    keys: ["루프", "loop", "broadcast", "storm", "stp", "spanning", "학교 전체가 느", "스위치 불빛이 계속", "깜빡", "전부 느려", "mac flapping", "flap"],
    cause: "랜선 하나가 같은 스위치(또는 허브)에 양쪽 모두 꽂혀 패킷이 끝없이 돌고 있습니다. 한 층 또는 학교 전체가 갑자기 매우 느려집니다.",
    steps: [
      "최근 교실에 소형 허브·공유기를 새로 설치했거나 랜선을 정리했는지 확인합니다.",
      "스위치 표시등이 모두 동시에 매우 빠르게 깜빡이면 루프일 가능성이 높습니다.",
      "아래 '자동 복구 실행'으로 루프가 생긴 포트를 찾아 차단합니다.",
      "차단된 포트에 연결된 랜선을 찾아 한쪽을 뽑습니다."
    ],
    minutes: 15, level: "어려움", auto: "루프 포트 탐지 및 자동 차단", onsite: false
  },
  {
    id: "bandwidth", name: "대역폭 포화 (속도 저하)", cat: "서비스",
    keys: ["느려", "느림", "속도", "버퍼링", "동영상이 끊", "대역폭", "트래픽", "업데이트", "다운로드", "로딩", "랙", "slow", "latency", "지연"],
    cause: "윈도우 업데이트·대용량 다운로드·동영상 스트리밍이 몰려 학교 회선 대역폭이 가득 찼습니다.",
    steps: [
      "지금 대규모 업데이트나 영상 수업이 진행 중인지 확인합니다.",
      "불필요한 다운로드·클라우드 동기화를 잠시 멈춥니다.",
      "아래 '자동 복구 실행'으로 수업용 트래픽을 우선 처리하는 QoS 정책을 적용합니다.",
      "매일 같은 시간에 반복되면 업데이트 예약 시간을 방과 후로 옮깁니다."
    ],
    minutes: 10, level: "보통", auto: "수업 우선 QoS 정책 적용", onsite: false
  },
  {
    id: "isp", name: "외부 인터넷 회선 장애", cat: "서비스",
    keys: ["전체 인터넷", "모든 교실", "학교 전체", "외부망", "isp", "회선", "gateway", "게이트웨이", "8.8.8.8", "request timed out", "destination host unreachable", "인터넷 없음", "no internet", "wan"],
    cause: "학교 안 네트워크는 정상이지만 통신사(외부) 회선이 끊겨 학교 전체가 인터넷에 접속하지 못합니다.",
    steps: [
      "교내 서버(예: 학교 내부 시스템)는 접속되는지 확인합니다. 되면 외부 회선 문제입니다.",
      "전산실 회선 장비(라우터) 표시등을 확인합니다.",
      "통신사 장애 접수 번호로 회선 장애를 신고합니다.",
      "아래 '기술자 출동 요청'으로 접수하면 통신사와 담당 기술자에게 함께 전달됩니다."
    ],
    minutes: 40, level: "어려움", auto: null, onsite: true
  },
  {
    id: "hw", name: "네트워크 장비 고장 (전원·과열)", cat: "장비",
    keys: ["전원", "안 켜", "불이 안", "팬", "과열", "고장", "power", "타는 냄새", "소음", "fan fail", "temperature", "psu", "재부팅이 반복"],
    cause: "스위치·AP·라우터 자체의 전원부나 냉각 팬이 고장 났습니다. 원격으로는 복구할 수 없습니다.",
    steps: [
      "장비 전원 케이블과 멀티탭 스위치를 확인합니다.",
      "과열·타는 냄새가 나면 즉시 전원을 끄고 주변을 비웁니다.",
      "아래 '기술자 출동 요청'으로 교체를 접수합니다. 장비 위치(층·실)를 함께 적어 주세요."
    ],
    minutes: 60, level: "어려움", auto: null, onsite: true
  },
  {
    id: "block", name: "사이트 접속 차단 (보안 정책)", cat: "서비스",
    keys: ["차단", "blocked", "403", "정책", "방화벽", "유해", "접근이 거부", "access denied", "firewall", "접속이 막"],
    cause: "학교망 보안 정책(유해사이트 차단·방화벽)에 의해 특정 사이트가 막혀 있습니다. 장애가 아니라 정책에 따른 차단입니다.",
    steps: [
      "차단 안내 화면이 뜨는지 확인하고 사이트 주소를 기록합니다.",
      "수업에 꼭 필요한 사이트라면 정보 담당 교사에게 예외 등록을 요청합니다.",
      "예외가 승인되면 브라우저 캐시를 지우고 다시 접속합니다."
    ],
    minutes: 15, level: "쉬움", auto: null, onsite: false
  }
];

/* 증상 빠른 선택 버튼 → 연결되는 장애 유형 */
window.SYMPTOMS = [
  { label: "와이파이가 안 보여요", hit: ["ap_down"] },
  { label: "와이파이가 자꾸 끊겨요", hit: ["weak"] },
  { label: "비밀번호가 안 맞대요", hit: ["auth"] },
  { label: "인터넷이 너무 느려요", hit: ["bandwidth", "loop"] },
  { label: "사이트만 안 열려요", hit: ["dns", "block"] },
  { label: "랜선을 꽂아도 안 돼요", hit: ["link", "dhcp"] },
  { label: "학교 전체가 안 돼요", hit: ["isp", "loop"] },
  { label: "IP 충돌이 떠요", hit: ["conflict"] },
  { label: "장비 불이 꺼져 있어요", hit: ["hw", "ap_down"] }
];

window.SCHOOLS = ["한빛초등학교", "새솔중학교", "미래고등학교", "푸른초등학교", "해오름중학교", "누리고등학교"];
window.PLACES = ["교무실", "행정실", "전산실", "도서관", "과학실", "1-1반", "2-3반", "3-2반", "4-1반", "강당"];

window.NOTICES = [
  { date: "2026-11-24", title: "겨울방학 전 무선 AP 펌웨어 일괄 업데이트 안내" },
  { date: "2026-11-18", title: "장애 접수 시 로그 파일 첨부 방법이 쉬워졌습니다" },
  { date: "2026-11-10", title: "관리자 대시보드에 학교별 실시간 상태 기능 추가" },
  { date: "2026-11-03", title: "802.1X 인증서 갱신에 따른 기기 재접속 안내" }
];

/* 데모용 샘플 로그 (로그 분석 화면의 '샘플 로그 불러오기') */
window.SAMPLE_LOG = `2026-11-26 08:52:11 INFO  core-sw1 %SYS-5-CONFIG_I: Configured from console
2026-11-26 08:55:02 INFO  ap-3f-02 client 3c:22:fb:1a:09:7e associated ssid=SCHOOL_EDU
2026-11-26 09:01:47 WARN  ap-3f-02 high channel utilization 87% on ch 6 (interference)
2026-11-26 09:02:10 WARN  ap-3f-02 client 3c:22:fb:1a:09:7e disassociated reason=roaming low rssi -79dBm
2026-11-26 09:03:31 ERROR dhcp-srv pool SCHOOL_3F exhausted, DHCPDISCOVER from a4:83:e7:21:5c:10 no free lease
2026-11-26 09:03:32 ERROR dhcp-srv pool SCHOOL_3F exhausted, DHCPDISCOVER from a4:83:e7:21:5c:44 no free lease
2026-11-26 09:03:40 WARN  client-3-2 obtained APIPA address 169.254.12.7
2026-11-26 09:05:12 ERROR floor3-sw %LINK-3-UPDOWN: Interface Gi0/14, changed state to down
2026-11-26 09:05:15 ERROR floor3-sw %LINK-3-UPDOWN: Interface Gi0/14, changed state to up
2026-11-26 09:05:18 ERROR floor3-sw %LINK-3-UPDOWN: Interface Gi0/14, changed state to down
2026-11-26 09:07:44 ERROR dns-cache query edu.example.kr timeout, server not found (ERR_NAME_NOT_RESOLVED)
2026-11-26 09:10:03 WARN  fw-01 blocked https://game.example.com policy=harmful-site
2026-11-26 09:12:26 ERROR core-sw1 %SW_MATM-4-MACFLAP_NOTIF: Host 00:1b:44:11:3a:b7 flapping between Gi0/3 and Gi0/7
2026-11-26 09:12:27 ERROR core-sw1 broadcast storm detected on Gi0/7 (82% of bandwidth)
2026-11-26 09:13:02 INFO  core-sw1 %SPANTREE-2-BLOCK_PVID_LOCAL: Blocking Gi0/7
2026-11-26 09:20:41 WARN  ap-2f-05 authentication failed for user t2026_kim (EAP timeout, radius)
2026-11-26 09:31:09 INFO  ap-3f-02 channel changed 6 -> 11 by RRM
2026-11-26 09:44:55 WARN  wan-rtr latency to 8.8.8.8 212ms (threshold 100ms) bandwidth 96%
2026-11-26 09:58:30 INFO  dhcp-srv pool SCHOOL_3F lease cleanup, 41 addresses released`;
