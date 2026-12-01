import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { QuizPage } from './quiz/QuizPage'
import { EmptyState } from './components/ui'
import { HomePage } from './home/HomePage'
import { parseQuizPrefill } from './quiz/prefill'
import { CardsPage } from './components/cards/CardsPage'
import { PbqPage } from './components/pbq/PbqPage'

const linkButton =
  'inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-contrast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

function Page({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children ?? (
        <EmptyState title="Coming soon" description="This screen is a placeholder for now." />
      )}
    </section>
  )
}

export const Home = () => <HomePage />
export const Quiz = () => {
  const [params] = useSearchParams()
  return (
    <Page title="Quiz">
      <QuizPage prefill={parseQuizPrefill(params)} />
    </Page>
  )
}
export const Cards = () => (
  <Page title="Cards">
    <CardsPage />
  </Page>
)
export const Pbq = () => (
  <Page title="PBQs">
    <PbqPage />
  </Page>
)
export const Objectives = () => <Page title="Objectives" />
export const Settings = () => <Page title="Settings" />

export const NotFound = () => (
  <Page title="Page not found">
    <EmptyState
      title="Nothing here"
      description="That page does not exist."
      action={
        <Link to="/" className={linkButton}>
          Go home
        </Link>
      }
    />
  </Page>
)
