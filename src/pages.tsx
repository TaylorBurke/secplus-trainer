import type { ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { QuizPage } from './quiz/QuizPage'
import { EmptyState } from './components/ui'
import { HomePage } from './home/HomePage'
import { parseQuizPrefill } from './quiz/prefill'
import { SettingsPage } from './settings/SettingsPage'
import { CardsPage } from './components/cards/CardsPage'
import { PbqPage } from './components/pbq/PbqPage'
import { ObjectivesPage } from './objectives/ObjectivesPage'
import { ReaderPage } from './reads/ReaderPage'
import { ReadsPage } from './reads/ReadsPage'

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
      <QuizPage key={params.toString()} prefill={parseQuizPrefill(params)} />
    </Page>
  )
}
export const Cards = () => {
  const [params] = useSearchParams()
  return (
    <Page title="Cards">
      <CardsPage key={params.toString()} initialObjective={params.get('objective') ?? undefined} />
    </Page>
  )
}
export const Pbq = () => (
  <Page title="PBQs">
    <PbqPage />
  </Page>
)
export const Reads = () => (
  <Page title="Reads">
    <ReadsPage />
  </Page>
)
export const Reader = () => {
  const { id = '' } = useParams()
  return <ReaderPage id={id} />
}
export const Objectives = () => (
  <Page title="Objectives">
    <ObjectivesPage />
  </Page>
)
export const Settings = () => (
  <Page title="Settings">
    <SettingsPage />
  </Page>
)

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
