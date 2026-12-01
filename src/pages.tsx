import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { QuizPage } from './quiz/QuizPage'
import { Badge, Card, EmptyState, ProgressBar } from './components/ui'
import { SettingsPage } from './settings/SettingsPage'
import { CardsPage } from './components/cards/CardsPage'
import { PbqPage } from './components/pbq/PbqPage'
import { ObjectivesPage } from './objectives/ObjectivesPage'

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

export const Home = () => (
  <Page title="Home">
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Exam readiness</h2>
        <Badge tone="accent">Placeholder</Badge>
      </div>
      <ProgressBar value={0} label="Exam readiness" />
      <Link to="/quiz" className={`${linkButton} sm:self-start`}>
        Start a quiz
      </Link>
    </Card>
  </Page>
)
export const Quiz = () => {
  const [params] = useSearchParams()
  return (
    <Page title="Quiz">
      <QuizPage initialObjective={params.get('objective') ?? undefined} />
    </Page>
  )
}
export const Cards = () => {
  const [params] = useSearchParams()
  return (
    <Page title="Cards">
      <CardsPage initialObjective={params.get('objective') ?? undefined} />
    </Page>
  )
}
export const Pbq = () => (
  <Page title="PBQs">
    <PbqPage />
  </Page>
)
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
