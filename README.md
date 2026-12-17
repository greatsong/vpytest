# VPyTest

[웹에서 시작하기](https://greatsong.github.io/vpytest/) · [문제 은행](https://greatsong.github.io/vpytest/#bank) · [학생 자습서](https://greatsong.github.io/vpytest-guide/students.html) · [교사 연수 교재](https://greatsong.github.io/vpytest-guide/)

고등학교 정보 수업에서 파이썬 코드와 3D 실행 결과를 함께 읽고 예측하는 한 기기용 연습판입니다. 계정과 서버 저장소를 사용하지 않습니다. 연습용 예제와 가상 자료를 사용하세요.

1. 공개 문제 50에서 도전 레벨을 고르고 교사가 추첨합니다.
2. 학생이 혼자 연습한 후 교사와 구술을 시작합니다. 교사가 조건, 질문과 목표를 수정하거나 무작위로 정한 뒤 확정합니다.
3. 실행 결과를 예측하고 코드를 고칩니다. 교사는 관찰 근거를 남기고 읽기 10점, 쓰기 20점 범위에서 영역별 최고 레벨을 확정합니다.
4. 필요한 기록을 내려받고 다음 학생으로 넘어갑니다. 새로고침하면 현재 기록이 사라집니다.

공개판에는 구술 변형이 포함됩니다. 같은 기기에서 교사가 함께 사용하는 연습용이며 교사 인증과 성적 보관 기능은 없습니다. 교실망 제출과 로컬 AI, 음성 받아쓰기는 별도 교사용 실행판에서 지원합니다.

## 꼬리질문과 사고 과정

공개 50문제에서 문제마다 근거 질문 한 개(1~2번)와 적용 질문 한 개(3~5번)를 뽑거나 직접 고릅니다. 학생이 첫 설명을 제출하면 근거 질문이 나타나고 여기에 답하면 적용 질문이 열립니다. 추첨 시간은 1초, 3초, 5초 중 고르고 효과음을 끌 수 있습니다. 교사는 아직 답하지 않은 질문을 한 회차에 한 번 교체할 수 있습니다. 두 답을 모두 관찰한 경우 인정 개수에 따라 A(2), B(1), C(0)로 표시합니다. 미관찰은 보류합니다.

구술 설계에서 ‘예측은 실물 화이트보드로 받기’를 켜면 객관식 보기를 숨깁니다. 학생은 실행 전 예측을 그리고 코드의 근거를 설명합니다. 실행 후에는 처음 그림을 남긴 채 다른 색으로 수정합니다. 교사는 그림과 구술의 관찰 내용을 기록할 수 있습니다. 사진은 앱이 수집하지 않습니다.

연습에서는 다른 입력으로 풀이를 검증하고 스스로 점검합니다. 구술 후에는 기본 질문에 대한 판단 근거 예시를 열어 볼 수 있습니다. 연습 자기 점검과 추첨 결과에는 별도 배점이 없습니다. [교사 수업 노트](https://greatsong.github.io/vpytest-guide/questions.html)에서 레벨별 활용 예를 살펴보세요.

## 실행 구조와 소스

docs 폴더가 배포본입니다. 화면과 실행을 담당하는 JavaScript, Python 분석기 원문과 문항 데이터가 들어 있습니다. 미리 분석한 정적 장면은 fast-scene.js에서 해석합니다. 새 코드는 analysis-worker.js에서 구문 분석합니다. 소리와 애니메이션, 지원하지 않는 문법은 별도 실행 화면의 Pyodide로 실행합니다. 학생 입력을 서버로 제출하지 않습니다. 사이트 제공자는 정적 파일 요청을 받습니다.

[VPyLab 원본 소스](https://github.com/vpylab/vpylab/tree/b18662edf4af118411202a15d944945d5321773c)와 [소스 내려받기](https://github.com/vpylab/vpylab/archive/b18662edf4af118411202a15d944945d5321773c.zip)에서 해당 버전의 공개 실행기를 확인할 수 있습니다. 해당 버전의 client에서 npm ci와 npm run build:standalone을 실행하면 server/shared/standalone-runtime.generated.js가 만들어집니다. style과 script를 player.css와 player.js로 분리했습니다. 2026-12-17에 블롭 워커의 Pyodide 기준 주소를 배포 주소에 맞게 고치고, 격리된 실행 프레임에서는 서비스 워커 캐시 조회를 껐습니다. 재호스팅할 때는 player.js와 stage.html의 사이트 주소, 허용 출처를 함께 바꾸고 스크립트와 WebAssembly 정적 파일에 교차 출처 읽기를 허용해야 합니다.

[라이선스](LICENSE)와 [저작권 고지](NOTICE) 및 [구성 요소별 고지](docs/licenses)를 확인하세요. VPyLab 공개 실행기는 AGPL-3.0-or-later, Three.js와 React는 MIT, [Pyodide 0.27.0 소스](https://github.com/pyodide/pyodide/tree/0.27.0)와 [프로젝트 고지](docs/licenses/pyodide.txt), [JavaScript 패키지 고지](docs/licenses/Apache-2.0.txt)를 함께 제공합니다. Pretendard는 [SIL OFL](docs/Pretendard-OFL.txt)입니다. 핀볼 예제의 [출처와 원저작자](docs/licenses/vpylab/demos/month-projects/remix/ATTRIBUTION.md)와 MIT 고지를 포함합니다.
