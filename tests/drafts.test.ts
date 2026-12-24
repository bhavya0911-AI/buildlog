import { expect, it } from 'vitest'
import { addToDraft, draftFolder, getDraft, moveDraft, newDraft, setDraft } from '../src/renderer/src/lib/drafts'

const picture = { name: 'a.png', mediaType: 'image/png' as const, data: 'AA==' }

it('keeps a new session’s message with the folder it was written for', () => {
  const [shop, blog] = [newDraft('/work/shop'), newDraft('/work/blog')]
  setDraft(shop, { text: 'Add a cart', images: [picture] })
  expect(getDraft(blog)).toEqual({ text: '', images: [] })
  expect(draftFolder()).toBe('/work/shop')
  // Picking another folder on the page takes it along.
  moveDraft(shop, blog)
  expect(getDraft(shop).text).toBe('')
  expect(getDraft(blog)).toEqual({ text: 'Add a cart', images: [picture] })
  // Unless something is waiting there.
  setDraft(shop, { text: 'Other' })
  moveDraft(shop, blog)
  expect(getDraft(blog).text).toBe('Add a cart')
  expect(getDraft(shop).text).toBe('Other')
  setDraft(shop, null)
  setDraft(blog, null)
  expect(draftFolder()).toBeNull()
})

it('adds a plan item to what is written, once', () => {
  const key = newDraft('/work/shop')
  addToDraft(key, 'Apple Pay')
  addToDraft(key, 'Apple Pay')
  expect(getDraft(key).text).toBe('Apple Pay')
  addToDraft(key, 'Coupons')
  expect(getDraft(key).text).toBe('Apple Pay\n\nCoupons')
  setDraft(key, null)
})
