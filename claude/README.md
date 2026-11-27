# 영상 타임스탬프 분석기 — Claude Code 플러그인

이 폴더는 Codex 플러그인과 별개인 **Claude Code 전용 버전**입니다. 저장소 루트의 Codex 파일은 사용하지 않습니다.

## 설치

Claude Code에서:

```
/plugin install video-timestamp-analyzer --marketplace tlatndms2-droid/video-timestamp-analyzer
```

필요 프로그램: Node.js 18+ (`winget install OpenJS.NodeJS.LTS`), yt-dlp (`winget install yt-dlp.yt-dlp`)

## 들어 있는 스킬

| 스킬 | 언제 쓰나 | 예시 |
|---|---|---|
| `youtube-summary` | 링크 + "정리/요약" → 정해진 형식으로 바로 한국어 정리 | `https://youtu.be/... 정리해 줘` · `3줄 요약` · `정리하고 저장해 줘` |
| `video-timestamp-analyzer` | 9가지 양식 × 3가지 출력 × 4단계 길이의 상세 분석 | `이 영상 타임스탬프 분석해 줘` · `상세 해설형으로 분석` |

- 자막 수집: `skills/youtube-summary/scripts/fetch_transcript.mjs` (YouTube 내부 API → 실패 시 yt-dlp)
- 저장 위치: `~/Videos/Claude 영상 정리/YYYY-MM-DD_제목.md` (Obsidian 호환 YAML 포함)
- 타임스탬프: `[04:44](https://www.youtube.com/watch?v=ID&t=284#t=04:44)` 형식의 클릭 가능한 링크
