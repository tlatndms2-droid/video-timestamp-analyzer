# 영상 타임스탬프 분석기

영상 자막을 바탕으로 내용을 상세하게 정리하고, 설명이 시작되는 시점을 클릭 가능한 YouTube 타임스탬프로 연결하는 플러그인입니다. **Codex**와 **Claude Code** 두 곳에서 쓸 수 있도록 버전을 따로 제공합니다.

| | Codex 버전 | Claude Code 버전 |
|---|---|---|
| 위치 | 저장소 루트 (`skills/instructions/`, `.codex-plugin/`) | `claude/` 폴더 |
| 버전 | `0.7.12` | `0.1.1` |
| 자막 확보 | 사용자가 자막을 제공 | 링크만 주면 스크립트가 자막을 직접 가져옴 |
| 빠른 요약 | 없음 | `youtube-summary` 스킬 |

두 버전은 서로의 파일을 사용하지 않습니다. 한쪽을 고쳐도 다른 쪽에는 영향이 없습니다.

## 제공 기능

- 자막에 근거해 영상의 핵심 내용과 주제별 설명을 구성합니다.
- 분석 양식 9종, 출력 방식 3종, 글 길이 4종 중 사용자가 선택한 조건을 적용합니다.
- 주요 설명마다 원본 영상의 해당 시각으로 이동하는 타임스탬프 링크를 넣습니다.
  예: `[04:44](https://www.youtube.com/watch?v=영상ID&t=284#t=04:44)`
- Claude Code 버전에는 다음 기능이 추가로 있습니다.
  - **빠른 요약(`youtube-summary`)**: 링크와 함께 "정리해 줘"라고 하면 정해진 형식의 한국어 요약을 바로 만듭니다. 영상 정보, 한 줄 요약, 핵심 아이디어, 챕터별 정리, 수치 표, 따라 하려면 필요한 것, 감안할 점이 들어갑니다.
  - **자막 자동 수집**: 사람이 올린 원어 자막 → 자동 생성 원어 자막 → 다른 언어 → 자동 번역 순으로 자막을 고릅니다. 자막 없음, 비공개·연령 제한, 요청 차단(429)을 구분해서 알려 줍니다.
  - **노트 저장**: 요청하면 `~/Videos/Claude 영상 정리/YYYY-MM-DD_제목.md`로 저장하고, 맨 위에 Obsidian 호환 YAML을 넣습니다.

## 사용

### Codex

Codex에서 **영상 타임스탬프 분석기** 플러그인을 설치한 뒤 영상 링크와 자막을 제공하고 원하는 분석을 요청하세요. 플러그인 지침에 따라 분석 양식, 출력 방식, 글 길이를 선택해야 합니다.

### Claude Code

1. 필요 프로그램을 설치합니다.

   ```powershell
   winget install OpenJS.NodeJS.LTS
   winget install yt-dlp.yt-dlp
   ```

2. Claude Code에서 플러그인을 설치합니다.

   ```
   /plugin install video-timestamp-analyzer --marketplace tlatndms2-droid/video-timestamp-analyzer
   ```

3. 새 대화에서 다음처럼 요청합니다.

   | 하고 싶은 것 | 예시 |
   |---|---|
   | 빠른 요약 | `https://youtu.be/... 정리해 줘` |
   | 짧은 요약 | `이 영상 3줄 요약` |
   | 정리 후 저장 | `정리하고 저장해 줘` |
   | 상세 분석 | `이 영상 타임스탬프 분석해 줘` (양식 → 출력 방식 → 길이를 차례로 물어봄) |

이 저장소는 독립 실행형 프로그램이나 Obsidian 플러그인이 아닙니다. 동영상을 내려받거나 음성을 자동 전사하는 코드도 없습니다. Claude Code 버전의 스크립트는 YouTube에 이미 있는 자막과 메타데이터만 가져옵니다.

## 저장소 구성

### Codex 버전

- `plugin.json`: 플러그인 이름, 설명, 버전 등 메타데이터
- `.codex-plugin/plugin.json`: Codex 플러그인 메타데이터
- `skills/instructions/SKILL.md`: 공통 동작 및 분석 지침
- `skills/instructions/references/`: 분석 양식과 작성 규칙
- `skills/instructions/lookup/`: 참고 자료 검색용 인덱스

### Claude Code 버전

- `.claude-plugin/marketplace.json`: Claude Code 설치용 목록 (`claude/` 폴더를 가리킴)
- `claude/.claude-plugin/plugin.json`: Claude Code 플러그인 메타데이터
- `claude/skills/youtube-summary/SKILL.md`: 빠른 요약 지침
- `claude/skills/youtube-summary/scripts/fetch_transcript.mjs`: 자막·메타데이터 수집 스크립트 (Node.js, 외부 패키지 없음)
- `claude/skills/video-timestamp-analyzer/SKILL.md`: 9가지 양식의 상세 분석 지침
- `claude/skills/video-timestamp-analyzer/references/`: 분석 양식과 작성 규칙 (Codex 버전에서 복사해 별도로 관리)

## 관련 저장소

- [video-tutorial](https://github.com/tlatndms2-droid/video-tutorial): 이 분석기로 장면을 정한 뒤, 한국어 자막 클립·주석 캡처·움짤이 들어간 Obsidian 튜토리얼을 만듭니다. 마찬가지로 Codex와 Claude Code 버전이 있습니다.

## 버전

- Codex 버전: `0.7.12`
- Claude Code 버전: `0.1.1`
