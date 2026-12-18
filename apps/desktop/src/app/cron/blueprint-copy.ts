import type { AutomationBlueprint } from '@/hermes'

import translations from './blueprints.zh.json'

/** A gateway can be newer than this renderer. Match the reviewed default instructions
 *  verbatim so an upstream edit or a profile-specific prefill is never silently replaced.
 *  Keep the query cache in its original language and all non-text fields server-owned. */
export function localizedBlueprint(template: AutomationBlueprint, locale: string): AutomationBlueprint {
  if (
    locale !== 'zh' ||
    template.source !== 'builtin' ||
    template.plugin ||
    !Object.hasOwn(translations, template.key)
  ) {
    return template
  }

  const { en, zh } = translations[template.key as keyof typeof translations]
  const { prefill } = template

  if (
    template.title !== en.title ||
    template.description !== en.description ||
    prefill?.name !== en.title ||
    prefill.prompt !== en.prompt
  ) {
    return template
  }

  return {
    ...template,
    title: zh.title,
    description: zh.description,
    prefill: { ...prefill, name: zh.title, prompt: zh.prompt }
  }
}
