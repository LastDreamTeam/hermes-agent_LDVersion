import { redesignCopy } from '@/i18n/redesign-copy'
import type { BundledLocale } from '@/i18n/types'

interface DownloadCopy {
  title: string
  releases: string
}

const copy = {
  en: { title: 'Download app', releases: 'All LD releases' },
  fr: { title: 'Télécharger l’application', releases: 'Toutes les versions LD' },
  de: { title: 'App herunterladen', releases: 'Alle LD-Versionen' },
  es: { title: 'Descargar aplicación', releases: 'Todas las versiones de LD' },
  ja: { title: 'アプリをダウンロード', releases: 'すべての LD リリース' },
  zh: { title: '下载客户端', releases: '全部 LD 版本' },
  'zh-hant': { title: '下載用戶端', releases: '所有 LD 版本' },
  ru: { title: 'Скачать приложение', releases: 'Все версии LD' },
  ar: { title: 'تنزيل التطبيق', releases: 'جميع إصدارات LD' }
} satisfies Record<BundledLocale, DownloadCopy>

export const portalDownloadCopy = redesignCopy('portalDownload', copy)
