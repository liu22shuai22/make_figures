import { expect, it } from 'vitest'
import { resolveBrief } from './compareBusiness'

const brief = { text: 'submit order', business: {
  roles: ['customer'], objects: ['order'], steps: ['submit order'], branches: [],
} }

it('reuses the current brief on retry without a model call', async () => {
  const signal = new AbortController().signal
  expect(await resolveBrief(brief.text, brief, signal, async () => {
    throw new Error('unexpected extraction')
  })).toBe(brief)
})

it('never falls back to an unrelated brief on extraction failure', async () => {
  await expect(resolveBrief('refund', brief, new AbortController().signal, async () => {
    throw new Error('offline')
  })).rejects.toThrow('offline')
})

it('does not start extraction after cancellation', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(resolveBrief('refund', brief, controller.signal, async () => {
    throw new Error('unexpected extraction')
  })).rejects.toMatchObject({ name: 'AbortError' })
})
