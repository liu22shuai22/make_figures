/** One-off helper: seed welcomeLocaleJa.ts from en block (manual JP pass still needed). */
import fs from 'fs'
import path from 'path'

const localePath = path.join(import.meta.dirname, '../src/locale.ts')
const outPath = path.join(import.meta.dirname, '../src/welcomeLocaleJa.ts')
const src = fs.readFileSync(localePath, 'utf8')
const start = src.indexOf('  en: {')
const asConst = src.indexOf('} as const')
const end = src.lastIndexOf('  },', asConst)
if (start < 0 || end < 0 || end <= start) throw new Error('Could not find en block')
const enInner = src.slice(start + '  en: {'.length, end)

const replacements = [
  ["brandSub: 'Natural language into editable structure'", "brandSub: '自然言語から編集可能な構造へ'"],
  ["topNavLabel: 'Page navigation'", "topNavLabel: 'ページ内ナビ'"],
  ["{ label: 'How it works', target: 'welcome-how' }", "{ label: '仕組み', target: 'welcome-how' }"],
  ["{ label: 'Features', target: 'caps-title' }", "{ label: 'できること', target: 'caps-title' }"],
  ["{ label: 'Scenarios', target: 'scenes-title' }", "{ label: 'シナリオ', target: 'scenes-title' }"],
  ["{ label: 'FAQ', target: 'faq-title' }", "{ label: 'よくある質問', target: 'faq-title' }"],
  ["{ label: 'Docs', target: 'docs' }", "{ label: 'ドキュメント', target: 'docs' }"],
  ["{ label: 'Releases', target: 'releases' }", "{ label: 'リリース', target: 'releases' }"],
  ["login: 'Sign in'", "login: 'ログイン'"],
  ["logout: 'Sign out'", "logout: 'ログアウト'"],
  ["enterWorkbench: 'Open workbench'", "enterWorkbench: 'ワークベンチへ'"],
  ["heroTitleBefore: 'Generate'", "heroTitleBefore: '自然言語で'"],
  ["heroBrand: 'Semantic Sand'", "heroBrand: '意味の砂'"],
  ["heroSgi: 'To SGI'", "heroSgi: 'SGIへ'"],
  ["startDrawing: 'Start drawing'", "startDrawing: '描き始める'"],
  ["trySample: 'Try a sample'", "trySample: 'サンプルを試す'"],
  ["stepsLabel: 'How it works'", "stepsLabel: '使い方'"],
  ["demoWrite: 'Writing'", "demoWrite: '入力中'"],
  ["demoDrawing: 'Drawing'", "demoDrawing: '生成中'"],
  ["demoGenerate: 'Generate'", "demoGenerate: '生成'"],
  ["footQuickStart: 'Quick start'", "footQuickStart: 'クイックスタート'"],
  ["footWorkbench: 'Workbench'", "footWorkbench: 'ワークベンチ'"],
  ["footFeedback: 'Feedback'", "footFeedback: 'フィードバック'"],
  ["pageTitle: 'Semantic Sand · editable diagrams from natural language'",
    "pageTitle: 'Semantic Sand · 自然言語から編集可能な図へ'"],
  ["title: 'How did you find Semantic Sand?'", "title: 'Semantic Sand をどこで知りましたか？'"],
  ["closeAria: 'Close survey'", "closeAria: 'アンケートを閉じる'"],
  ["heroSub: 'Describe your system, get editable diagrams, export PNG or SVG.'",
    "heroSub: 'システムを書き、編集可能な図を生成し、PNG または SVG で出力します。'"],
  ["heroSubLine: 'Switch E-R, use case, sequence, or flowchart in the workbench. Sample on the right.'",
    "heroSubLine: 'ワークベンチで E-R・ユースケース・シーケンス・フローを切替。右側はサンプルです。'"],
  ["tryEr: 'E-R'", "tryEr: 'E-R 図'"],
  ["tryUsecase: 'Use case'", "tryUsecase: 'ユースケース'"],
  ["trySequence: 'Sequence'", "trySequence: 'シーケンス'"],
  ["tryFlow: 'Flowchart'", "tryFlow: 'フロー'"],
  ["steps: ['Describe', 'Review & tweak', 'Download'] as string[]", "steps: ['記述', '確認と調整', '画像を保存'] as string[]"],
  ["demoOverview: 'E-R overview'", "demoOverview: 'E-R 全体'"],
  ["demoUsecase: 'Use case'", "demoUsecase: 'ユースケース'"],
  ["demoSequence: 'Sequence'", "demoSequence: 'シーケンス'"],
  ["demoFlow: 'Flowchart'", "demoFlow: 'フロー'"],
  ["demoFilesAria: 'Sample figures'", "demoFilesAria: 'サンプル図の切替'"],
  ["github: 'View source on GitHub'", "github: 'GitHub でソースを見る'"],
  ["footLegal: 'Figures render in the browser; drafts and channel keys stay on your device by default.'",
    "footLegal: '図はブラウザで生成。草稿とチャネル鍵は既定で端末内に留まります。'"],
]

let jaInner = enInner
for (const [from, to] of replacements) {
  jaInner = jaInner.split(from).join(to)
}

const out = `/** 歓迎ページ日本語（ワークベンチなどは英語 UI を共用） */\nexport const welcomeCopyJa = {\n${jaInner}\n} as const\n`
fs.writeFileSync(outPath, out)
console.log('wrote', outPath)