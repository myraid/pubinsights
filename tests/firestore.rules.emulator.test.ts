import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore'

let env: RulesTestEnvironment

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-pubinsights',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  })
})

beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users/alice'), { email: 'alice@example.com' })
  })
})

afterAll(async () => {
  await env.cleanup()
})

describe('users/{uid}', () => {
  it('lets the owner read their own doc', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertSucceeds(getDoc(doc(db, 'users/alice')))
  })

  it('denies another user reading the doc', async () => {
    const db = env.authenticatedContext('bob').firestore()
    await assertFails(getDoc(doc(db, 'users/alice')))
  })

  it('denies client create that sets subscriptionTier', async () => {
    const db = env.authenticatedContext('carol').firestore()
    await assertFails(setDoc(doc(db, 'users/carol'), { email: 'c@example.com', subscriptionTier: 'creator' }))
  })

  it('allows client create without billing fields', async () => {
    const db = env.authenticatedContext('carol').firestore()
    await assertSucceeds(setDoc(doc(db, 'users/carol'), { email: 'c@example.com' }))
  })

  it('allows the exact new-user doc the client creates on first sign-in', async () => {
    const db = env.authenticatedContext('carol').firestore()
    await assertSucceeds(
      setDoc(doc(db, 'users/carol'), {
        email: 'c@example.com',
        displayName: 'Carol',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    )
  })

  it('denies the old new-user shape that included subscriptionTier', async () => {
    const db = env.authenticatedContext('carol').firestore()
    await assertFails(
      setDoc(doc(db, 'users/carol'), {
        email: 'c@example.com',
        displayName: 'Carol',
        isPremium: false,
        subscriptionTier: 'free',
        operationsCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    )
  })
})

describe('users/{uid} server-owned fields on update', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/dave'), {
        email: 'd@example.com',
        displayName: 'Dave',
        subscriptionTier: 'creator',
        usage: { '2026-12': { sections: 5 } },
      })
    })
  })

  it('denies a full-replace setDoc that would wipe usage and tier', async () => {
    const db = env.authenticatedContext('dave').firestore()
    await assertFails(setDoc(doc(db, 'users/dave'), { email: 'd@example.com' }))
  })

  it('allows the owner to update displayName only', async () => {
    const db = env.authenticatedContext('dave').firestore()
    await assertSucceeds(updateDoc(doc(db, 'users/dave'), { displayName: 'David' }))
  })

  it('denies a merge update that sets usage', async () => {
    const db = env.authenticatedContext('dave').firestore()
    await assertFails(setDoc(doc(db, 'users/dave'), { usage: {} }, { merge: true }))
  })
})

describe('projects/{projectId}/manuscripts/**', () => {
  const base = 'projects/p1/manuscripts/m1'
  const sectionPath = `${base}/chapters/c1/sections/s1`

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore()
      await setDoc(doc(db, 'projects/p1'), { userId: 'alice' })
      await setDoc(doc(db, base), { userId: 'alice', projectId: 'p1', status: 'in_progress', completedChapters: 0 })
      await setDoc(doc(db, `${base}/chapters/c1`), { chapterNumber: 1, status: 'not_started', content: '' })
      await setDoc(doc(db, sectionPath), {
        sectionNumber: 1,
        status: 'approved',
        content: 'old',
        comments: [],
      })
    })
  })

  it('lets the owner read but not another user', async () => {
    await assertSucceeds(getDoc(doc(env.authenticatedContext('alice').firestore(), sectionPath)))
    await assertFails(getDoc(doc(env.authenticatedContext('bob').firestore(), sectionPath)))
  })

  it('denies a non-owner updating a section', async () => {
    const db = env.authenticatedContext('bob').firestore()
    await assertFails(updateDoc(doc(db, sectionPath), { content: 'hijacked' }))
  })

  it('denies client update of a section to approved', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), sectionPath), { sectionNumber: 1, status: 'review', content: 'x' })
    })
    await assertFails(updateDoc(doc(db, sectionPath), { status: 'approved' }))
  })

  it('allows client update of a section from approved to review', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertSucceeds(updateDoc(doc(db, sectionPath), { status: 'review', content: 'restored' }))
  })

  it('denies review exception from other statuses', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), sectionPath), { sectionNumber: 1, status: 'generating', content: 'x' })
    })
    await assertFails(updateDoc(doc(db, sectionPath), { status: 'review' }))
  })

  it('denies status review combined with another locked field', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertFails(updateDoc(doc(db, sectionPath), { status: 'review', sectionNumber: 9 }))
  })

  it('allows editing content and comments', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertSucceeds(updateDoc(doc(db, sectionPath), { content: 'new', comments: [{ id: '1' }] }))
  })

  it('denies client update of locked chapter and manuscript fields', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertFails(updateDoc(doc(db, `${base}/chapters/c1`), { chapterNumber: 5 }))
    await assertFails(updateDoc(doc(db, `${base}/chapters/c1`), { status: 'complete' }))
    await assertFails(updateDoc(doc(db, base), { completedChapters: 10 }))
    await assertSucceeds(updateDoc(doc(db, `${base}/chapters/c1`), { content: 'hello' }))
  })

  it('denies client create of manuscripts, chapters and sections', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertFails(setDoc(doc(db, 'projects/p1/manuscripts/m2'), { userId: 'alice', projectId: 'p1' }))
    await assertFails(setDoc(doc(db, `${base}/chapters/c2`), { chapterNumber: 1 }))
    await assertFails(setDoc(doc(db, `${base}/chapters/c1/sections/s2`), { sectionNumber: 1 }))
  })

  it('denies client delete', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertFails(deleteDoc(doc(db, sectionPath)))
    await assertFails(deleteDoc(doc(db, base)))
  })
})
