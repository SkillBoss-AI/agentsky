"use strict";

/**
 * The language a call note is written in, and the words it is written with.
 *
 * A note is read by the people who were on the call, so its headings, labels
 * and summary follow the language they spoke rather than the app's English.
 * The languages are the ones this Mac can transcribe on device (SenseVoice
 * covers Chinese, Cantonese, English, Japanese and Korean); anything else is
 * written in English.
 */

const NOTE_WORDS = {
  en: {
    incompleteTranscription: "Transcription incomplete. Automatic recognition could not finish; check the preserved recording for missing content.",
    incompleteRecording: "Recording incomplete. Some audio was not captured; the transcript cannot cover the entire call.",
    draft: "Draft — the meeting is still in progress.",
    noNearAudio: "No microphone audio was captured. The transcript may cover only the other side.",
    incompleteSummary: "Summary incomplete — some transcript portions could not be processed. Check the original transcript.",
    unavailableSummary: "Summary unavailable. The transcript is preserved; your agent can review it when connected.",
    name: "English",
    dateLocale: undefined,
    call: "Call",
    unknownTime: "unknown time",
    unknown: "unknown",
    seconds: (n) => `${n} seconds`,
    minutes: (n) => `${n} minutes`,
    duration: "Duration",
    source: "Source",
    with: "With",
    estimated: "(estimated)",
    withOutside: "people outside this workspace",
    withInside: "this workspace only",
    withUnclear: "unclear — some attendees could not be placed",
    meeting: "Meeting",
    probably: " (probably)",
    recording: "Recording",
    attendees: "Attendees",
    noAudio: "No audio was captured for this call. AgentSky needs permission to record system audio before the other side can be transcribed.",
    noFarAudio: "No audio from the other side was captured. If they spoke, AgentSky needs permission to record system audio.",
    endedEarly: "Call notes stopped before this call ended, so the note ends early.",
    summary: "Summary",
    decisions: "Decisions",
    actionItems: "Action items",
    ownerSep: ": ",
    due: (when) => ` — due ${when}`,
    dueText: (when) => `(by ${when})`,
    followUps: "Follow-ups",
    voices: "Voices on the other side",
    notRecognised: " (not recognised)",
    voicesGuess: "These voices were not clearly apart from each other, so treat the count as a guess rather than a fact.",
    transcript: "Transcript",
    me: "Me",
    them: "Them",
    noModel: "_Nothing was transcribed: this Mac has no on-device speech model for the dictation language, and a call is never sent to a server. The recording is still here. Either add that language in System Settings › Keyboard › Dictation, or download SenseVoice in Settings › Voice — it covers Chinese, English, Cantonese, Japanese and Korean and runs on this Mac._",
    nothing: "_Nothing was transcribed for this call._",
    unrecognised: "_Speech was heard on this call, but the on-device recogniser for the dictation language recognised none of it — usually because the call was in another language. The recording is kept. Download SenseVoice in Settings › Voice (Chinese, English, Cantonese, Japanese and Korean, on this Mac), or set the dictation language to the language of your calls._",
  },
  zh: {
    incompleteTranscription: "转写不完整：自动识别未能完成，请对照保留的录音核对缺漏。",
    incompleteRecording: "录音不完整：部分声音未被采集，转写无法覆盖整场通话。",
    draft: "草稿：会议仍在进行，待办尚未最终确认。",
    noNearAudio: "没有采集到麦克风声音，转写可能仅包含对方的发言。",
    incompleteSummary: "总结不完整：部分转写未能处理，请核对原始转写。",
    unavailableSummary: "暂时无法生成总结。转写已保留，连接后可交给 agent 整理。",
    name: "Simplified Chinese",
    dateLocale: "zh-CN",
    call: "通话",
    unknownTime: "时间未知",
    unknown: "未知",
    seconds: (n) => `${n} 秒`,
    minutes: (n) => `${n} 分钟`,
    duration: "时长",
    source: "来源",
    with: "参与方",
    estimated: "（推测）",
    withOutside: "有工作区以外的人",
    withInside: "仅本工作区成员",
    withUnclear: "不确定——部分参会人无法识别",
    meeting: "会议",
    probably: "（可能）",
    recording: "录音",
    attendees: "参会人",
    noAudio: "这通电话没有录到声音。AgentSky 需要“录制系统音频”权限，才能转写对方的声音。",
    noFarAudio: "没有录到对方的声音。如果对方说了话，AgentSky 需要“录制系统音频”权限。",
    endedEarly: "通话还没结束，会议记录就停止了，所以这份记录不完整。",
    summary: "摘要",
    decisions: "决定",
    actionItems: "待办",
    ownerSep: "：",
    due: (when) => `（截止：${when}）`,
    dueText: (when) => `（${when}）`,
    followUps: "后续跟进",
    voices: "对方的声音",
    notRecognised: "（未识别）",
    voicesGuess: "这几个声音没有被清楚地区分开，人数只是估计，不是事实。",
    transcript: "转写",
    me: "我",
    them: "对方",
    noModel: "_没有转写：这台 Mac 没有听写语言的本机语音模型，而通话从不发送到服务器。录音还在。可以在“系统设置 › 键盘 › 听写”里添加这个语言，或在“设置 › 语音”里下载 SenseVoice——它支持中文、英文、粤语、日语和韩语，在这台 Mac 上运行。_",
    nothing: "_这通电话没有转写出任何内容。_",
    unrecognised: "_这通电话里听到了说话声，但听写语言的本机识别器一个字也没识别出来——通常是因为通话用的是另一种语言。录音已保留。可以在“设置 › 语音”里下载 SenseVoice（中文、英文、粤语、日语和韩语，在这台 Mac 上运行），或把听写语言设成你通话常用的语言。_",
  },
  ja: {
    incompleteTranscription: "文字起こしが完了していません。保存された録音で抜けを確認してください。",
    incompleteRecording: "録音が不完全です。一部の音声が収録されていないため、通話全体を文字起こしできません。",
    draft: "下書き：会議は進行中です。アクションはまだ確定していません。",
    noNearAudio: "マイク音声が取得されていません。文字起こしは相手側のみの可能性があります。",
    incompleteSummary: "要約は不完全です。一部の文字起こしを処理できませんでした。原文を確認してください。",
    unavailableSummary: "要約を生成できません。文字起こしは保存されており、接続後にエージェントへ依頼できます。",
    name: "Japanese",
    dateLocale: "ja-JP",
    call: "通話",
    unknownTime: "時刻不明",
    unknown: "不明",
    seconds: (n) => `${n} 秒`,
    minutes: (n) => `${n} 分`,
    duration: "時間",
    source: "ソース",
    with: "相手",
    estimated: "（推定）",
    withOutside: "ワークスペース外の人を含む",
    withInside: "このワークスペースのメンバーのみ",
    withUnclear: "不明——一部の参加者を特定できません",
    meeting: "会議",
    probably: "（おそらく）",
    recording: "録音",
    attendees: "参加者",
    noAudio: "この通話の音声は録音されていません。相手側を文字起こしするには、AgentSky にシステム音声の録音を許可する必要があります。",
    noFarAudio: "相手側の音声は録音されていません。相手が話していた場合は、AgentSky にシステム音声の録音を許可してください。",
    endedEarly: "通話の終了前に記録が止まったため、このメモは途中で終わっています。",
    summary: "要約",
    decisions: "決定事項",
    actionItems: "アクションアイテム",
    ownerSep: "：",
    due: (when) => `（期限：${when}）`,
    dueText: (when) => `（${when}）`,
    followUps: "フォローアップ",
    voices: "相手側の声",
    notRecognised: "（未識別）",
    voicesGuess: "これらの声ははっきり区別できなかったため、人数は推定です。",
    transcript: "文字起こし",
    me: "自分",
    them: "相手",
    noModel: "_文字起こしされていません。この Mac には音声入力言語のオンデバイス音声モデルがなく、通話がサーバーに送られることはありません。録音は残っています。「システム設定 › キーボード › 音声入力」でその言語を追加するか、「設定 › 音声」で SenseVoice をダウンロードしてください。中国語・英語・広東語・日本語・韓国語に対応し、この Mac 上で動作します。_",
    nothing: "_この通話では何も文字起こしされませんでした。_",
    unrecognised: "_この通話では話し声が聞こえましたが、音声入力言語のオンデバイス認識では何も認識できませんでした。多くの場合、通話が別の言語だったためです。録音は残しています。「設定 › 音声」で SenseVoice（中国語・英語・広東語・日本語・韓国語、この Mac 上で動作）をダウンロードするか、音声入力言語を通話の言語に設定してください。_",
  },
  ko: {
    incompleteTranscription: "자동 전사가 완료되지 않았습니다. 보존된 녹음에서 누락된 내용을 확인하세요.",
    incompleteRecording: "녹음이 불완전합니다. 일부 음성이 녹음되지 않아 전체 통화를 전사할 수 없습니다.",
    draft: "초안: 회의가 진행 중이며 할 일은 아직 확정되지 않았습니다.",
    noNearAudio: "마이크 오디오가 수집되지 않았습니다. 상대방의 발언만 기록되었을 수 있습니다.",
    incompleteSummary: "일부 받아쓰기를 처리하지 못해 요약이 불완전합니다. 원문을 확인하세요.",
    unavailableSummary: "요약을 생성할 수 없습니다. 받아쓰기는 보존되며 연결 후 에이전트에게 검토를 요청할 수 있습니다.",
    name: "Korean",
    dateLocale: "ko-KR",
    call: "통화",
    unknownTime: "시간 알 수 없음",
    unknown: "알 수 없음",
    seconds: (n) => `${n}초`,
    minutes: (n) => `${n}분`,
    duration: "길이",
    source: "출처",
    with: "참여자",
    estimated: "(추정)",
    withOutside: "워크스페이스 외부 사람 포함",
    withInside: "이 워크스페이스 구성원만",
    withUnclear: "불분명 — 일부 참석자를 확인할 수 없음",
    meeting: "회의",
    probably: " (추정)",
    recording: "녹음",
    attendees: "참석자",
    noAudio: "이 통화는 오디오가 녹음되지 않았습니다. 상대방을 받아쓰려면 AgentSky에 시스템 오디오 녹음 권한이 필요합니다.",
    noFarAudio: "상대방의 오디오가 녹음되지 않았습니다. 상대방이 말했다면 AgentSky에 시스템 오디오 녹음 권한이 필요합니다.",
    endedEarly: "통화가 끝나기 전에 기록이 멈춰서 이 노트는 중간에 끝납니다.",
    summary: "요약",
    decisions: "결정 사항",
    actionItems: "할 일",
    ownerSep: ": ",
    due: (when) => ` — 기한 ${when}`,
    dueText: (when) => `(${when})`,
    followUps: "후속 조치",
    voices: "상대방 목소리",
    notRecognised: " (인식되지 않음)",
    voicesGuess: "이 목소리들은 뚜렷하게 구분되지 않았으므로 인원수는 추정치입니다.",
    transcript: "받아쓰기",
    me: "나",
    them: "상대방",
    noModel: "_받아쓴 내용이 없습니다. 이 Mac에는 받아쓰기 언어용 온디바이스 음성 모델이 없고, 통화는 절대 서버로 전송되지 않습니다. 녹음은 그대로 있습니다. 시스템 설정 › 키보드 › 받아쓰기에서 해당 언어를 추가하거나, 설정 › 음성에서 SenseVoice를 다운로드하세요. 중국어, 영어, 광둥어, 일본어, 한국어를 지원하며 이 Mac에서 실행됩니다._",
    nothing: "_이 통화에서는 받아쓴 내용이 없습니다._",
    unrecognised: "_이 통화에서 말소리는 들렸지만 받아쓰기 언어의 온디바이스 인식기가 아무것도 인식하지 못했습니다. 대개 통화가 다른 언어였기 때문입니다. 녹음은 보관됩니다. 설정 › 음성에서 SenseVoice(중국어, 영어, 광둥어, 일본어, 한국어, 이 Mac에서 실행)를 다운로드하거나, 받아쓰기 언어를 통화 언어로 설정하세요._",
  },
};

function count(text, pattern) {
  return (text.match(pattern) ?? []).length;
}

/**
 * The language a call was held in: read from what was said, or, when nothing
 * was transcribed, from the dictation locale the call was listened to in.
 *
 * `lines` are transcript lines (`{ text }`); `locale` is a BCP 47 tag such as
 * "zh-CN". Answers one of the keys of `NOTE_WORDS`. A CJK character carries
 * roughly a word, so a few English terms in a Chinese call leave it Chinese.
 */
function noteLanguage(lines, locale) {
  const text = (Array.isArray(lines) ? lines : []).map((line) => line?.text ?? "").join("");
  const kana = count(text, /[぀-ヿ]/g);
  const hangul = count(text, /[가-힯ᄀ-ᇿ]/g);
  const han = count(text, /[㐀-鿿]/g);
  const latin = count(text, /[A-Za-z]/g);
  const cjk = kana + hangul + han;
  if (cjk > 0 && cjk * 3 >= latin) {
    if (kana >= cjk * 0.1) return "ja";
    if (hangul >= cjk * 0.3) return "ko";
    return "zh";
  }
  if (latin > 0) return "en";
  const prefix = String(locale ?? "").toLowerCase().split(/[-_]/)[0];
  if (prefix === "zh" || prefix === "yue") return "zh";
  return NOTE_WORDS[prefix] ? prefix : "en";
}

/** The words for a language from `noteLanguage`, English for anything else. */
function noteWords(language) {
  return NOTE_WORDS[language] ?? NOTE_WORDS.en;
}

/**
 * Time into the call as `mm:ss` (`h:mm:ss` past an hour) for an ISO timestamp,
 * counted from `origin`; an already-relative stamp is returned as is, and an
 * unreadable one as "".
 */
function callClock(at, origin) {
  if (typeof at !== "string" || !at) return "";
  if (/^\[?\d{1,2}(:\d{2}){1,2}\]?$/.test(at)) return at.replace(/[[\]]/g, "");
  const from = Date.parse(origin ?? "");
  const to = Date.parse(at);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "";
  const total = Math.max(0, Math.round((to - from) / 1000));
  const hours = Math.floor(total / 3600);
  const clock = `${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  return hours ? `${hours}:${clock}` : clock;
}

module.exports = { NOTE_WORDS, callClock, noteLanguage, noteWords };
