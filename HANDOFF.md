# 인계 문서

## 프로젝트 목적

이 저장소는 **영상 타임스탬프 분석기** 플러그인의 지침과 참고 문서를 관리합니다. 영상 자막에서 근거를 찾아 내용을 정리하고, 설명과 관련된 시점으로 이동하는 YouTube 링크를 결과에 포함하는 것이 핵심입니다.

같은 저장소에 두 버전이 있습니다.

- **Codex 버전**: 저장소 루트. 지침과 참고 문서만 있는 Codex 플러그인입니다.
- **Claude Code 버전**: `claude/` 폴더. Codex 버전의 지침을 복사해 Claude Code에 맞게 고쳤고, 자막 수집 스크립트와 빠른 요약 스킬을 추가했습니다.

두 버전은 서로의 파일을 읽지 않습니다. 같은 원본 파일을 함께 쓰면 한쪽을 고칠 때 다른 쪽 동작이 바뀌기 때문에 일부러 분리했습니다.

## 현재 구성

### Codex 버전 (`0.7.12`)

- 플러그인 패키지 메타데이터: `plugin.json`, `.codex-plugin/plugin.json`
- 공통 동작 지침: `skills/instructions/SKILL.md`
- 분석 양식별 자료 및 공통 작성 규칙: `skills/instructions/references/`
- 참고 자료 인덱스: `skills/instructions/lookup/knowledge-index.json`

### Claude Code 버전 (`0.1.1`)

- 설치용 목록: `.claude-plugin/marketplace.json` (source `./claude`)
- 플러그인 메타데이터: `claude/.claude-plugin/plugin.json`
- 빠른 요약 스킬: `claude/skills/youtube-summary/SKILL.md`
- 자막 수집 스크립트: `claude/skills/youtube-summary/scripts/fetch_transcript.mjs`
- 상세 분석 스킬: `claude/skills/video-timestamp-analyzer/SKILL.md`
- 분석 양식 참고 문서: `claude/skills/video-timestamp-analyzer/references/`

## 동작상 중요한 제약

### 공통

- 새 분석 요청에서 양식, 출력 방식, 글 길이는 현재 요청에서 선택받습니다. 과거 선택을 자동으로 다시 쓰지 않습니다.
- 주요 타임스탬프는 실제 자막의 시작 시각을 근거로 작성합니다. 링크 형식은 `[MM:SS](https://www.youtube.com/watch?v=ID&t=총초#t=MM:SS)`입니다.
- 이 저장소에는 동영상 다운로드·재생·음성 인식 프로그램이 없습니다.

### Codex 버전

- 전체 분석 전에 영상 링크와 자막, 세 가지 설정이 필요합니다. 자막은 사용자가 제공합니다.

### Claude Code 버전

- **빠른 요약(`youtube-summary`)**은 선택 절차 없이 정해진 형식으로 바로 정리합니다. 사용자가 "3줄 요약"처럼 분량을 지정하면 그것을 따릅니다.
- **상세 분석(`video-timestamp-analyzer`)**은 Codex 버전과 같은 선택 절차를 따릅니다. 다만 분석 양식(9개)은 채팅으로, 출력 방식과 글 길이는 선택 질문 창으로 받을 수 있습니다.
- **자막 수집 스크립트**
  - YouTube 내부 API를 먼저 쓰고, 실패하면 yt-dlp `--skip-download`로 자막만 받습니다.
  - 자막 우선순위: 사람이 올린 원어 → 자동 생성 원어 → 다른 언어 → 자동 번역(최후 수단, 결과에 표시).
  - 다국어 더빙 영상은 음성 트랙마다 자동 자막이 생기므로, 원본 음성 트랙(ID 끝 `.4`)이나 yt-dlp의 `language` 값으로 원어를 판별합니다.
  - 종료 코드: 0 성공, 2 자막 없음, 3 비공개·연령 제한·회원 전용·삭제, 4 요청 차단(429·봇 확인), 1 기타.
  - 차단 시 `--cookies-from-browser`로 재시도할 수 있습니다. 쿠키 사용은 사용자 동의 후에만 합니다.
- **노트 저장**: 요청할 때만 `~/Videos/Claude 영상 정리/YYYY-MM-DD_제목.md`로 저장합니다. 날짜는 정리한 날짜입니다.
- 필요 프로그램: Node.js 18 이상, yt-dlp. Python은 필요 없습니다.

## 변경할 때

1. 고칠 버전을 먼저 정합니다. **Codex용은 루트 파일, Claude용은 `claude/` 폴더만** 고칩니다. 두 버전에 같은 변경이 필요하면 각각 따로 반영합니다.
2. 먼저 해당 버전의 `SKILL.md`와 관련 참고 문서를 확인합니다.
3. 한 주제의 규칙은 한 곳에서 관리하고, 반복되는 규칙을 여러 문서에 중복 추가하지 않습니다.
4. 플러그인 이름이나 기능을 바꾸면 메타데이터 파일과 README 설명이 일치하는지 확인합니다.
   - Codex: `plugin.json`, `.codex-plugin/plugin.json`
   - Claude Code: `claude/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (두 파일의 버전을 맞춤)
5. 지침을 수정한 뒤에는 frontmatter, 내부 링크, 파일 경로와 메타데이터 버전을 점검합니다. Claude Code 버전은 `claude plugin validate .`로 검사합니다.
6. 자막 스크립트를 고치면 사람이 올린 자막이 있는 영상, 다국어 더빙 영상, 없는 영상 ID로 다시 시험합니다.
7. GitHub Release는 별도 요청이 있을 때만 발행합니다.
