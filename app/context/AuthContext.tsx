"use client"

import { createContext, useContext, useEffect, useState } from "react"
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  User,
  UserCredential
} from "firebase/auth"
import { doc, getDoc, setDoc, onSnapshot } from "firebase/firestore"
import { auth, db } from "../lib/firebase/config"

export interface FeatureFlags {
  coauthoring?: boolean
}

export type SubscriptionTier = 'free' | 'creator' | 'beta'

interface AuthContextType {
  user: User | null
  loading: boolean
  featureFlags: FeatureFlags
  subscriptionTier: SubscriptionTier
  signIn: (email: string, password: string) => Promise<UserCredential>
  signUp: (email: string, password: string) => Promise<UserCredential>
  signInWithGoogle: () => Promise<UserCredential>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType)

export const useAuth = () => useContext(AuthContext)

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [featureFlags, setFeatureFlags] = useState<FeatureFlags>({})
  const [subscriptionTier, setSubscriptionTier] = useState<SubscriptionTier>('free')

  useEffect(() => {
    let unsubUserDoc: (() => void) | undefined
    let active = true

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      // Drop the previous user's listener before handling this auth change
      unsubUserDoc?.()
      unsubUserDoc = undefined

      try {
        if (user) {
          setUser(user)

          // Check if user document exists
          const userDoc = await getDoc(doc(db, 'users', user.uid))

          if (!userDoc.exists()) {
            // Create new user document if it doesn't exist
            await setDoc(doc(db, 'users', user.uid), {
              email: user.email,
              displayName: user.displayName,
              createdAt: new Date(),
              updatedAt: new Date()
            })
            setFeatureFlags({})
          } else if (active && auth.currentUser?.uid === user.uid) {
            // Set tier and flags before loading clears; the listener below keeps them live
            const data = userDoc.data()
            setFeatureFlags(data?.featureFlags ?? {})
            setSubscriptionTier((data?.subscriptionTier as SubscriptionTier) ?? 'free')
          }

          // Live updates: the snapshot delivers the current values immediately,
          // and again whenever the doc changes (e.g. after a Stripe upgrade).
          // Skip if the effect was torn down or the user changed while awaiting above.
          if (active && auth.currentUser?.uid === user.uid) {
            unsubUserDoc = onSnapshot(
              doc(db, 'users', user.uid),
              snap => {
                const data = snap.data()
                setFeatureFlags(data?.featureFlags ?? {})
                setSubscriptionTier((data?.subscriptionTier as SubscriptionTier) ?? 'free')
              },
              err => console.error('[AuthContext] user doc listener', err)
            )
          }
        } else {
          setUser(null)
          setFeatureFlags({})
          setSubscriptionTier('free')
        }
      } catch (e) {
        console.error('Failed to load or create user document', e)
      } finally {
        setLoading(false)
      }
    })

    return () => {
      active = false
      unsubUserDoc?.()
      unsubscribe()
    }
  }, [])

  const signIn = async (email: string, password: string) => {
    return signInWithEmailAndPassword(auth, email, password)
  }

  const signUp = async (email: string, password: string) => {
    return createUserWithEmailAndPassword(auth, email, password)
  }

  const signInWithGoogle = async () => {
    const provider = new GoogleAuthProvider()
    return signInWithPopup(auth, provider)
  }

  const logout = async () => {
    await signOut(auth)
  }

  return (
    <AuthContext.Provider value={{ user, loading, featureFlags, subscriptionTier, signIn, signUp, signInWithGoogle, logout }}>
      {children}
    </AuthContext.Provider>
  )
}
