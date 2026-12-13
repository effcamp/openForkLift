import { Suspense } from 'react'
import { AppProvider } from '@/components/AppProvider'
import { Toaster } from '@/components/ui'
import { DocTitle } from '@/components/DocTitle'

export default function OnboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <Suspense>
        <main className="app wz-app">{children}</main>
        <Toaster />
        <DocTitle />
      </Suspense>
    </AppProvider>
  )
}
