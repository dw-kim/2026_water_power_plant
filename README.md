# 충주댐 수력발전 3D 디지털트윈

충주댐 수력발전소(수직축 프란시스 100MW × 4기)를 기준으로 만든 웹 디지털트윈입니다.

- **지도 화면**: MapLibre 위성지도와 3D 지형 위에 Three.js로 만든 댐·여수로·수압관로·발전소 모델을 올립니다. 댐을 클릭하면 발전소 내부로 이동합니다.
- **발전소 내부 화면**: 댐 단면, 수압관로, 수차·발전기 4기를 잘라 낸 컷어웨이 3D 화면입니다. 러너 회전, 가이드베인 개도, 물 흐름, 수위가 실시간 데이터에 맞춰 움직입니다.
- **데이터**: 수문·유체 / 기계 상태·설비 보호 / 전기·전력 계통 3개 분류로 호기별 실시간 값, 트렌드, 경보를 보여 줍니다.

## 실행

```bash
npm install
npm run dev        # 데이터 서버(:8787) + 웹(:5173) 동시 실행
```

브라우저에서 http://localhost:5173 을 엽니다. `http://localhost:5173/#plant` 로 열면 발전소 내부 화면으로 바로 들어갑니다.

| 명령 | 설명 |
|---|---|
| `npm run dev:web` | 웹만 실행합니다. 서버가 없으면 브라우저 안의 시뮬레이터로 자동 전환되고 상단에 "로컬 시뮬레이션"이 표시됩니다. |
| `npm run dev:server` | 데이터 서버만 실행합니다 (`ws://localhost:8787/ws`, `GET /api/snapshot`). |
| `npm run build` | 웹 정적 빌드 (`apps/web/dist`) |
| `npm run typecheck` | 전체 타입 검사 |

## GitHub Pages 배포

`main` 브랜치에 푸시하면 `.github/workflows/deploy-pages.yml`이 웹을 빌드해 GitHub Pages에 올립니다.

1. 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 바꿉니다. (처음 한 번만)
2. `main`에 푸시하거나 Actions 탭에서 워크플로를 직접 실행합니다.
3. 배포 주소: `https://<계정>.github.io/<저장소>/`

Pages에는 데이터 서버가 없으므로 `VITE_STATIC=true`로 빌드해 브라우저 안의 시뮬레이터로 동작합니다. 외부에 데이터 서버를 띄웠다면 `VITE_WS_URL=wss://서버주소/ws`를 지정해 빌드하면 그 서버에 접속합니다. 하위 경로는 `BASE_PATH`로 지정합니다.

## 구조

```
packages/shared/src
  plant.ts        충주댐 제원·좌표 (OSM 기반), 설비 정격값
  types.ts        PlantSnapshot / UnitData / Alarm 등 데이터 계약
  tags.ts         태그 메타데이터 (라벨, 단위, 3개 분류, 경보 임계값)
  simulator.ts    물리 기반 가상 데이터 생성기 (P = ρgQHη, 급전지시, 기동/정지, 이상 이벤트)
apps/server/src
  index.ts        WebSocket 서버. 1초 주기 스냅샷 송신, 급전지시·이상주입 수신
apps/web/src
  data/source.ts  WebSocket 연결, 실패 시 로컬 시뮬레이터로 대체
  map/            MapLibre 지도 + Three.js 커스텀 레이어 (damLayer.ts, 실사·위성영상 기준 배치)
  water/          물 셰이더 (흐르는 수면·거품, 관로 내부 물줄기, 물보라 파티클)
  plant/          발전소 내부 3D 씬 (PlantScene.ts), 화면 (PlantView.tsx)
  ui/             패널, 호기 데이터, 트렌드, 경보 컴포넌트
```

## 화면과 데이터 연결

| 3D 표현 | 바인딩 데이터 |
|---|---|
| 러너·주축·회전자 회전 | 회전 속도 (rpm, 실제 속도의 1/2로 표시) |
| 가이드베인 열림 각도 | 가이드베인 개도율 (%) |
| 수압관로·스파이럴·흡출관 내부 물줄기 속도/밀도 | 발전 방류량 (m³/s) |
| 방수로 수면 용승 거품, 물보라 | 호기별 방류량 |
| 저수지·방수로 수면 높이 | 상류·하류 수위 (EL.m) |
| 발전기 상태 링 색 / 점멸 | 운전 상태, 경보 (빨강 점멸) |
| 발전기 흔들림 | 주축 진동 (60μm 초과분) |
| 지도 위 발전소 지붕 표시등, 방수로 거품 | 호기 상태, 발전 방류량 |
| 지도 위 여수로 수문 높이, 문비별 물줄기·감세지 물보라 | 여수로 수문 개도 (중앙 문비부터 순차 개방), 여수로 방류량 |

## 실제 SCADA 연동 방법

1. `apps/server/src/index.ts`에서 `HydroSimulator` 대신 수집기를 연결합니다. OPC-UA는 `node-opcua`, MQTT는 `mqtt`, RDB 폴링 등을 쓸 수 있습니다.
2. 수집한 값을 `PlantSnapshot` 형식(`packages/shared/src/types.ts`)으로 맞춰 1초마다 브로드캐스트합니다. 웹은 수정할 필요가 없습니다.
3. 경보 임계값은 `tags.ts`의 `warnHi / alarmHi / warnLo / alarmLo`를 실제 설비 기준으로 바꿉니다.
4. 이력 조회가 필요하면 TimescaleDB나 InfluxDB에 스냅샷을 적재하고 `/api/history` 같은 엔드포인트를 추가합니다.
5. 운영 환경에서는 시뮬레이션 제어 패널(`PlantView.tsx`의 `.sim` 카드)과 `inject` 메시지 처리를 제거합니다.

## 데이터 출처와 한계

- **좌표**: 댐 마루와 발전소 부지 폴리곤은 OpenStreetMap에서 가져왔습니다 (way 200227245, 640393478, ODbL).
- **제원**: 댐 높이 97.5m, 길이 447m, 상시만수위 EL.141m, 400MW(100MW×4)는 공개 자료 기준입니다. 정격낙차 72m, 정격회전수 128.6rpm, 발전기 13.8kV, 여수로 수문 위치 등은 **추정치**이므로 실제 설비 데이터시트로 바꿔야 합니다 (`plant.ts`).
- **배치**: 여수로(6문)·감세지·취수탑·수압관로·개폐소·발전소 위치는 충주댐 실사 사진과 위성영상을 보고 맞췄습니다 (`damLayer.ts`의 `LAYOUT`). 여수로 월류 표고 EL.125m, 방류 능력, 발전소 부지 표고 EL.72m는 **추정치**입니다.
- **지형**: 공개 DEM(AWS Terrain Tiles, 약 30m 해상도)은 댐·감세지 주변을 실제보다 수십 m 높게 뭉갭니다. 그래서 지도 모델은 실제 표고로 그리고, 지형보다 항상 앞에 보이도록 깊이 버퍼를 비운 뒤 렌더링합니다. 그 결과 모델 일부(댐 양 끝 등)가 지형 언덕 위로 겹쳐 보일 수 있습니다.
- **지도 타일**: Esri World Imagery / Reference / Dark Gray를 씁니다. 상용 서비스로 배포할 때는 Esri 이용약관을 확인하거나 VWorld(국토정보플랫폼, API 키 필요) 타일로 바꾸세요.
- **3D 모델**: 기본 도형으로 만든 개념 모델입니다. 실제 설계 도면 기반의 glTF/GLB 모델로 바꾸면 정밀도가 높아집니다.

## 다음 단계 제안

- Blender 등으로 만든 GLB 정밀 모델로 교체 (`GLTFLoader`)
- 이력 DB 저장, 기간별 트렌드 조회, 보고서
- 발전량 예측(유입량, 급전 계획), 베어링 온도·진동 기반 이상 탐지 모델
- 조정지댐(하류)과 여수로 방류 시뮬레이션 추가
