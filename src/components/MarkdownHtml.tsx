import 'katex/dist/katex.min.css'
import DOMPurify, { type Config as DOMPurifyConfig } from 'dompurify'
import hljs from 'highlight.js'
import { Marked } from 'marked'
import markedAlert from 'marked-alert'
import markedFootnote from 'marked-footnote'
import { markedHighlight } from 'marked-highlight'
import markedKatex from 'marked-katex-extension'
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  splitProps,
  type JSX
} from 'solid-js'

import { HLJS_THEME_BG, type HljsTheme } from '../../generated/hljs-themes'

export type CodeTheme = 'none' | HljsTheme


////////////////////////////////////////////////////////////
// Helpers (Additional Features ) //////////////////////////
////////////////////////////////////////////////////////////
// ---------------------------------------------------------------------------
// Module-level singletons: one <link> for hljs theme CSS, one <style> for
// overrides. Shared across all MarkdownHtml instances. Refcount tracks active
// instances so the elements are cleaned up when the last one unmounts.
// ---------------------------------------------------------------------------
////////////////////////////////////////////////////////////
let refCount = 0
let hljsLink: HTMLLinkElement | null = null
let hljsStyle: HTMLStyleElement | null = null

function ensureHljsElements() {
  if (refCount++ > 0) return
  hljsLink = document.createElement('link')
  hljsLink.rel = 'stylesheet'
  hljsLink.id = 'hljs-theme'
  document.head.appendChild(hljsLink)

  hljsStyle = document.createElement('style')
  hljsStyle.id = 'hljs-overrides'
  hljsStyle.textContent = [
    '.hljs { background: transparent !important; }',
    '@keyframes code-copied-pop {',
    '  0%   { transform: scale(1); }',
    '  40%  { transform: scale(1.05); }',
    '  100% { transform: scale(1); }',
    '}',
    'pre.copied-flash { animation: code-copied-pop 0.35s ease-in-out; }'
  ].join('\n')
  document.head.appendChild(hljsStyle)
}

function releaseHljsElements() {
  if (--refCount > 0) return
  hljsLink?.remove()
  hljsStyle?.remove()
  hljsLink = null
  hljsStyle = null
}

function applyCodeTheme(theme: CodeTheme) {
  if (!hljsLink) return
  if (theme === 'none') {
    hljsLink.removeAttribute('href')
  } else {
    hljsLink.href = `/hljs/${theme}.css`
  }
}

function applyProseVars(el: HTMLElement, theme: CodeTheme) {
  if (theme === 'none') {
    el.style.removeProperty('--tw-prose-pre-bg')
    el.style.removeProperty('--tw-prose-pre-code')
  } else {
    const bg = HLJS_THEME_BG[theme as HljsTheme]
    el.style.setProperty('--tw-prose-pre-bg', bg ?? '')
    el.style.setProperty('--tw-prose-pre-code', 'inherit')
  }
}

export function getCodeThemeBg(theme: CodeTheme): string | null {
  if (theme === 'none') return null
  return HLJS_THEME_BG[theme as HljsTheme] ?? null
}

function useCodeBlockMiddleClick(container: HTMLDivElement) {
  const handler = (e: MouseEvent) => {
    if (e.button !== 1) return
    const pre = (e.target as HTMLElement).closest('pre')
    if (!pre || !container.contains(pre)) return
    const code = pre.querySelector('code')
    if (code) {
      e.preventDefault()
      navigator.clipboard.writeText(code.textContent ?? '').then(() => {
        pre.classList.remove('copied-flash')
        void pre.offsetWidth
        pre.classList.add('copied-flash')
        pre.addEventListener('animationend', () => pre.classList.remove('copied-flash'), {
          once: true
        })
      })
    }
  }
  container.addEventListener('auxclick', handler)
  onCleanup(() => container.removeEventListener('auxclick', handler))
}

export interface MarkdownHtmlProps extends JSX.HTMLAttributes<HTMLDivElement> {
  markdown: string
  codeTheme?: CodeTheme
  katex?: boolean
  domPurifyConfig?: DOMPurifyConfig
}


////////////////////////////////////////////////////////////
// Main Components /////////////////////////////////////////
////////////////////////////////////////////////////////////

// Client Side /////////////////////////////////////////////
/**
 * Client-only markdown renderer. Compatible with both SolidJS and SolidStart.
 * Renders nothing on the server; parses and sanitizes entirely on the client.
 * Uses onMount to structurally guarantee client-only execution.
 *
 * Pass `codeTheme` to control the highlight.js stylesheet. The component
 * manages a singleton <link> element shared across all instances.
 */
export function MarkdownHtml(props: MarkdownHtmlProps) {
  const [local, divProps] = splitProps(props, [
    'markdown',
    'codeTheme',
    'katex',
    'domPurifyConfig',
    'innerHTML'
  ])
  const [html, setHtml] = createSignal('')
  let containerRef!: HTMLDivElement

  onMount(() => {
    ensureHljsElements()
    onCleanup(releaseHljsElements)
    useCodeBlockMiddleClick(containerRef)
    createEffect(() => {
      if (local.codeTheme != null) {
        applyCodeTheme(local.codeTheme)
        applyProseVars(containerRef, local.codeTheme)
      }
    })
    createEffect(() => {
      setHtml(DOMPurify.sanitize(parseMarkdown(local.markdown, !!local.katex), local.domPurifyConfig))
    })
  })

  return <div {...divProps} ref={containerRef} innerHTML={html()} />
}

// SSR Server Side /////////////////////////////////////////////

/**
 * SSR-capable markdown renderer for SolidStart.
 * Pre-renders markdown on the server for faster initial paint.
 * Sanitizes with DOMPurify on the client during hydration.
 *
 * Scripts injected via innerHTML do not execute in the browser, so the raw
 * server-rendered HTML is safe from script execution before hydration replaces it.
 */
export function MarkdownHtmlSSR(props: MarkdownHtmlProps) {
  const [local, divProps] = splitProps(props, [
    'markdown',
    'codeTheme',
    'katex',
    'domPurifyConfig',
    'innerHTML'
  ])

  const serverHtml = createMemo(() => parseMarkdown(local.markdown, !!local.katex))
  const [html, setHtml] = createSignal(serverHtml())
  let containerRef!: HTMLDivElement

  onMount(() => {
    ensureHljsElements()
    onCleanup(releaseHljsElements)
    useCodeBlockMiddleClick(containerRef)
    createEffect(() => {
      if (local.codeTheme != null) {
        applyCodeTheme(local.codeTheme)
        applyProseVars(containerRef, local.codeTheme)
      }
    })
    createEffect(() => {
      setHtml(DOMPurify.sanitize(parseMarkdown(local.markdown, !!local.katex), local.domPurifyConfig))
    })
  })

  return <div {...divProps} ref={containerRef} innerHTML={html()} />
}

const sharedExtensions = [
  markedHighlight({
    emptyLangClass: 'hljs',
    langPrefix: 'hljs language-',
    highlight(code, lang) {
      const language = hljs.getLanguage(lang) ? lang : 'plaintext'
      return hljs.highlight(code, { language }).value
    }
  })
]

const sharedPlugins = [
  markedAlert(),
  markedFootnote(),
  {
    renderer: {
      code({ text, lang }: { text: string; lang?: string }) {
        const id = crypto.randomUUID()
        const langClass = lang ? `hljs language-${lang}` : 'hljs'
        return `<pre id="${id}"><code class="${langClass}">${text}</code></pre>\n`
      }
    }
  }
]

const marked = new Marked(...sharedExtensions).use(...sharedPlugins)
const markedWithKatex = new Marked(...sharedExtensions).use(
  markedKatex({ throwOnError: false }),
  ...sharedPlugins
)

function parseMarkdown(markdown: string, useKatex: boolean): string {
  if (!markdown.trim()) return ''
  const parser = useKatex ? markedWithKatex : marked
  return parser.parse(markdown, { async: false }) as string
}
