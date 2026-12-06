import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc } from 'firebase/firestore'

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
